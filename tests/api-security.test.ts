import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import worker, { scheduled } from "../src/server/index.ts";
import { readJsonBody } from "../src/server/security.ts";
import { readConfig } from "../scripts/read-config.mjs";

const token = "TEST_ONLY_TOKEN";
function auth(id: number) {
  const p = new URLSearchParams({ auth_date: String(Math.floor(Date.now()/1000)), user: JSON.stringify({ id, first_name: "Security QA" }) });
  const value = [...p].sort(([a],[b]) => a.localeCompare(b,"en")).map(([k,v])=>`${k}=${v}`).join("\n");
  p.set("hash",createHmac("sha256",createHmac("sha256","WebAppData").update(token).digest()).update(value).digest("hex"));
  return "tma " + p;
}
function fixture(t: any) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("CREATE TABLE d1_migrations(name TEXT,applied_at TEXT)");
  const migrations = new URL("../migrations/", import.meta.url);
  for (const name of readdirSync(migrations).filter(n => n.endsWith(".sql")).sort()) {
    db.exec(readFileSync(new URL(name,migrations),"utf8"));
    db.prepare("INSERT INTO d1_migrations VALUES(?, '2019-01-01 00:00:00')").run(name);
  }
  function prepare(sql: string) {
    const query = db.prepare(sql);
    let values: any[] = [];
    return {
      bind(...args: any[]) { values=args; return this; },
      async first() { return query.get(...values) || null; },
      async all() { return { results: query.all(...values) }; },
      async run() { return { meta: { changes: Number(query.run(...values).changes) } }; },
    };
  }
  let allowed = true;
  const env = {
    BOT_TOKEN: token, OWNER_TELEGRAM_ID: "1", BOT_USERNAME: "test_bot",
    DB: { prepare, async batch(statements: any[]) {
      db.exec("BEGIN");
      try { const result=[]; for (const s of statements) result.push(await s.run()); db.exec("COMMIT"); return result; }
      catch (e) { db.exec("ROLLBACK"); throw e; }
    } },
    ASSETS: { fetch: async () => new Response("<h1>Test app</h1>", {headers:{"Content-Type":"text/html"}}) },
    API_RATE_LIMITER: { limit: async () => ({ success: allowed }) },
  } as any;
  const row = (sql: string) => db.prepare(sql).get() as any;
  const call = async (path: string, data?: any, id=1, key=randomUUID(), headers: Record<string,string>={}) => {
    const response = await worker.fetch(new Request("https://club.test/api"+path, {
      method:data === undefined ? "GET" : "POST",
      headers:{ Authorization:auth(id),"Content-Type":"application/json","Idempotency-Key":key,...headers },
      body:data === undefined ? undefined : JSON.stringify(data),
    }),env);
    return { status:response.status, data:await response.json() as any, headers:response.headers };
  };
  return { db, env, row, call, block: () => { allowed=false; } };
}

test("member cannot access any owner API; foreign origins and forged identity are rejected", async t => {
  const f=fixture(t);
  for (const path of ["/admin/overview","/admin/settings","/admin/adjust","/admin/orders","/admin/resets/cancel","/admin/review","/admin/views","/admin/missions","/admin/products"])
    assert.equal((await f.call(path,path.endsWith("overview")?undefined:{},2)).status,403,path);
  assert.equal((await f.call("/me",undefined,1,randomUUID(),{Origin:"https://evil.test"})).status,403);
  assert.equal((await f.call("/me",undefined,1,randomUUID(),{Authorization:auth(1).replace("Security","Forged")})).status,401);
  assert.equal(f.row("SELECT count(*) n FROM operations").n,0);
});

test("moderator sees review queue but cannot read wallets, order delivery codes or owner audit", async t => {
  const f=fixture(t);
  await f.call("/me",undefined,2);
  f.db.exec("UPDATE users SET role='moderator' WHERE id='2'; INSERT INTO users(id,name,points) VALUES('3','Member',500); INSERT INTO orders(id,user_id,product_id,product_name,price,delivery) VALUES('secret','3','ozon','Gift',500,'PRIVATE-CERTIFICATE-CODE')");
  const reviewer=await f.call("/admin/overview",undefined,2);
  assert.equal(reviewer.status,200);
  assert.deepEqual(reviewer.data.orders,[]);
  assert.deepEqual(reviewer.data.users,[]);
  assert.ok(!JSON.stringify(reviewer.data).includes("PRIVATE-CERTIFICATE-CODE"));
  assert.equal((await f.call("/admin/overview")).data.orders[0].delivery,"PRIVATE-CERTIFICATE-CODE");
});

test("spin requires the displayed cost, retries are once-only and foreign keys never reveal a prize", async t => {
  const f=fixture(t);
  await f.call("/me",undefined,2);
  f.db.exec("UPDATE users SET points=1000 WHERE id='2'; UPDATE settings SET data=json_set(data,'$.wheel_enabled',json('true'))");
  assert.equal((await f.call("/spin",{},2)).status,400);
  assert.equal((await f.call("/spin",{expected_cost:0},2)).status,409);
  assert.equal((await f.call("/spin",{expected_cost:25},2)).status,409);
  assert.equal(f.row("SELECT points FROM users WHERE id='2'").points,1000);
  const key=randomUUID();
  const result=await f.call("/spin",{expected_cost:50},2,key);
  assert.equal(result.status,200);
  assert.equal(f.row("SELECT points FROM users WHERE id='2'").points,950+result.data.points);
  assert.deepEqual((await f.call("/spin",{expected_cost:50},2,key)).data,result.data);
  assert.equal(f.row("SELECT count(*) n FROM operations WHERE kind='spin'").n,1);
  const foreign=await f.call("/spin",{expected_cost:50},3,key);
  assert.equal(foreign.status,409);
  assert.equal(foreign.data.points,undefined);
});

test("moderator cannot approve or settle their own submissions", async t => {
  const f=fixture(t);
  await f.call("/me",undefined,2);
  f.db.exec("UPDATE users SET role='moderator' WHERE id='2'");
  const submitted=await f.call("/submissions",{mission_id:"trend",url:"https://www.tiktok.com/@qa/video/123",published_at:new Date().toISOString(),confirmed:true},2);
  assert.equal(submitted.status,201);
  assert.equal((await f.call("/admin/review",{id:submitted.data.id,action:"approve"},2)).status,403);
  assert.equal((await f.call("/admin/views",{id:submitted.data.id,views:999999,sampled_at:new Date().toISOString(),evidence:"self award"},2)).status,403);
  assert.equal(f.row("SELECT count(*) n FROM operations").n,0);
});

test("concurrent spins cannot spend the same balance twice", async t => {
  const f=fixture(t);
  await f.call("/me",undefined,2);
  f.db.exec("UPDATE users SET points=1000 WHERE id='2'; UPDATE settings SET data=json_set(data,'$.wheel_enabled',json('true'),'$.spin_cost',1000)");
  const results=await Promise.all([f.call("/spin",{expected_cost:1000},2),f.call("/spin",{expected_cost:1000},2)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal(f.row("SELECT count(*) n FROM operations WHERE kind='spin'").n,1);
  assert.ok(f.row("SELECT points FROM users WHERE id='2'").points>=0);
});

test("closed orders cannot be delivered or refunded twice; successful retry remains idempotent", async t => {
  const f=fixture(t);
  await f.call("/me");
  f.db.exec("INSERT INTO users(id,name) VALUES('2','Member'); INSERT INTO orders(id,user_id,product_id,product_name,price) VALUES('a','2','ozon','Gift',500),('b','2','ozon','Gift',500)");
  assert.equal((await f.call("/admin/orders",{id:"a",status:"cancelled"})).status,200);
  const before=f.row("SELECT count(*) n FROM notifications").n;
  assert.equal((await f.call("/admin/orders",{id:"a",status:"delivered",delivery:"Secret"})).status,409);
  assert.equal((await f.call("/admin/orders",{id:"a",status:"cancelled"})).status,409);
  assert.equal(f.row("SELECT count(*) n FROM notifications").n,before);
  const key=randomUUID(), data={id:"b",status:"delivered",delivery:"Secret"};
  assert.equal((await f.call("/admin/orders",data,1,key)).status,200);
  assert.equal((await f.call("/admin/orders",data,1,key)).status,200);
  assert.equal((await f.call("/admin/orders",{id:"b",status:"cancelled"})).status,409);
  assert.equal(f.row("SELECT points FROM users WHERE id='2'").points,500);
});

test("stale settings cannot overwrite economy or award status; completed reset cannot send cancellation", async t => {
  const f=fixture(t);
  const settings=(await f.call("/admin/overview")).data.settings;
  f.db.exec("INSERT INTO users(id,name,accepted,views) VALUES('2','Member',1,1)");
  const key=randomUUID();
  assert.equal((await f.call("/admin/settings",{...settings,notice:"new"},1,key)).status,200);
  assert.equal((await f.call("/admin/settings",{...settings,notice:"new"},1,key)).status,200);
  assert.equal((await f.call("/admin/settings",{...settings,top_videos:1,top_views:1})).status,409);
  assert.equal(f.row("SELECT top_at FROM users WHERE id='2'").top_at,null);
  f.db.exec("INSERT INTO reset_events VALUES('done','2020-01-01','2019-01-01','completed','{}')");
  assert.equal((await f.call("/admin/resets/cancel",{id:"done"})).status,409);
  assert.equal(f.row("SELECT count(*) n FROM notifications").n,0);
});

test("oversized chunked and multi-byte JSON is rejected by bytes without buffering all input", async () => {
  let chunks=0, cancelled=false;
  const body=new ReadableStream({pull(c){chunks++;c.enqueue(new Uint8Array(17000));},cancel(){cancelled=true;}});
  const request=new Request("https://club.test/api/test",{method:"POST",body,duplex:"half"} as any);
  await assert.rejects(readJsonBody(request),(e:any)=>e.status===413);
  assert.equal(cancelled,true);
  assert.ok(chunks<=3);
  await assert.rejects(readJsonBody(new Request("https://club.test",{method:"POST",body:JSON.stringify({text:"я".repeat(20000)})})),(e:any)=>e.status===413);
  for (const raw of ["null","[]","false","not json"]) await assert.rejects(readJsonBody(new Request("https://club.test",{method:"POST",body:raw})),(e:any)=>e.status===400);
});

test("rate limit runs before D1 writes and HTML security headers cannot bypass the Worker", async t => {
  const f=fixture(t);
  f.block();
  const blocked=await f.call("/me");
  assert.equal(blocked.status,429);
  assert.equal(blocked.headers.get("Retry-After"),"60");
  assert.equal(f.row("SELECT count(*) n FROM users").n,0);
  const response=await worker.fetch(new Request("https://club.test/app/wheel"),f.env);
  assert.match(response.headers.get("Content-Security-Policy")!,/frame-ancestors.*telegram/);
  assert.equal(response.headers.get("X-Content-Type-Options"),"nosniff");
  assert.equal(response.headers.get("Cache-Control"),"no-store");
  assert.equal(readConfig(new URL("../wrangler.jsonc",import.meta.url)).assets.run_worker_first,true);
});

test("overlapping notification workers acquire a single lease", async t => {
  const f=fixture(t);
  f.db.exec("INSERT INTO users(id,name) VALUES('2','Member'); INSERT INTO notifications(user_id,text) VALUES('2','Test only')");
  let calls=0, entered!:()=>void, release!:()=>void;
  const started=new Promise<void>(r=>{entered=r;}), gate=new Promise<void>(r=>{release=r;});
  t.mock.method(globalThis,"fetch",async()=>{calls++;entered();await gate;return Response.json({ok:true});});
  const first=scheduled(f.env);
  await started;
  await scheduled(f.env);
  assert.equal(calls,1);
  release(); await first;
  assert.ok(f.row("SELECT sent_at FROM notifications").sent_at);
  await scheduled(f.env);
  assert.equal(calls,1);
});
