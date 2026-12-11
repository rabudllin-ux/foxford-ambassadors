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
      bind(...args: any[]) { values=args.map(v=>v instanceof ArrayBuffer ? new Uint8Array(v) : v); return this; },
      async first() { const row:any=query.get(...values);if(row?.bytes instanceof Uint8Array)row.bytes=Array.from(row.bytes);return row || null; },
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
  for (const path of ["/admin/overview","/admin/settings","/admin/adjust","/admin/orders","/admin/resets/cancel","/admin/review","/admin/views","/admin/missions","/admin/products","/admin/access"])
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
  await f.call("/track",{track:"student"},2);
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
  await f.call("/track",{track:"student"},2);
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
  await f.call("/track",{track:"student"},2);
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

const parentHeaders = {"X-Admin-Track":"parent"};
async function addParentMission(f: any, id: string, proof_type="fact") {
  const result=await f.call("/admin/missions",{id,title:id,description:"Выполните задание",difficulty:"simple",base:80,bonus1:0,bonus2:0,bonus3:0,active:true,position:0,proof_type,platforms:[]},1,randomUUID(),parentHeaders);
  assert.equal(result.status,200,JSON.stringify(result.data));
}
test("one-time onboarding and owner track change preserve separate balances and legacy student history",async t=>{
  const f=fixture(t);
  assert.equal((await f.call("/me",undefined,2)).data.user.track_chosen,0);
  assert.equal((await f.call("/spin",{expected_cost:50},2)).status,409);
  assert.equal((await f.call("/track",{track:"parent"},2)).status,200);
  assert.equal((await f.call("/track",{track:"student"},2)).status,409);
  assert.equal((await f.call("/admin/track",{user_id:"2",track:"student",expected_track:"parent",reason:"Проверка"},2)).status,403);
  f.db.exec("UPDATE users SET points=700,accepted=12,views=20000,top_at='2026-01-01' WHERE id='2'; UPDATE parent_wallets SET points=90 WHERE user_id='2'");
  let me=(await f.call("/me",undefined,2)).data.user;
  assert.equal(me.points,90);assert.equal(me.top_at,null);assert.equal(me.accepted,0);
  assert.equal((await f.call("/admin/track",{user_id:"2",track:"student",expected_track:"parent",reason:"Исправление выбора"},1,randomUUID(),parentHeaders)).status,200);
  me=(await f.call("/me",undefined,2)).data.user;
  assert.equal(me.points,700);assert.equal(me.top_at,"2026-01-01");
  assert.equal(f.row("SELECT points FROM parent_wallets WHERE user_id='2'").points,90);
});

test("parent tasks have no weekly limit; pending and accepted tasks cannot repeat, rejected tasks can",async t=>{
  const f=fixture(t);await f.call("/track",{track:"parent"},2);
  let firstId="";
  for(let i=0;i<5;i++) {
    await addParentMission(f,"parent-"+i);
    const submission=await f.call("/submissions",{mission_id:"parent-"+i,comment:"Готово",confirmed:true},2);
    assert.equal(submission.status,201,JSON.stringify(submission.data));if(!i)firstId=submission.data.id;
  }
  assert.equal((await f.call("/submissions",{mission_id:"parent-0",confirmed:true},2)).status,409);
  assert.equal((await f.call("/admin/review",{id:firstId,action:"approve"})).status,404);
  const key=randomUUID(),review={id:firstId,action:"approve"};
  assert.equal((await f.call("/admin/review",review,1,key,parentHeaders)).status,200);
  assert.equal((await f.call("/admin/review",review,1,key,parentHeaders)).status,200);
  assert.equal(f.row("SELECT points FROM parent_wallets WHERE user_id='2'").points,80);
  assert.equal(f.row("SELECT points FROM users WHERE id='2'").points,0);
  assert.equal((await f.call("/submissions",{mission_id:"parent-0",confirmed:true},2)).status,409);
  const other=f.row("SELECT id FROM submissions WHERE mission_id='parent-1'").id;
  assert.equal((await f.call("/admin/review",{id:other,action:"reject",reason:"Исправьте скриншот"},1,randomUUID(),parentHeaders)).status,200);
  assert.equal((await f.call("/submissions",{mission_id:"parent-1",confirmed:true},2)).status,201);
  assert.equal((await f.call("/admin/views",{id:firstId,views:9999},1,randomUUID(),parentHeaders)).status,403);
  const pub=(await f.call("/public",undefined,2)).data;
  assert.equal(pub.track,"parent");assert.equal(pub.missions.length,5);assert.equal(pub.settings.weekly_limit,0);
});

test("student track keeps weekly quota and delayed payout while supporting multiple video platforms",async t=>{
  const f=fixture(t);await f.call("/track",{track:"student"},2);
  let id="";
  for(let i=0;i<4;i++){
    const r=await f.call("/submissions",{mission_id:"trend",url:"https://youtu.be/AAAAAAAAAA"+i,published_at:new Date().toISOString(),confirmed:true},2);
    assert.equal(r.status,i<3?201:409,JSON.stringify(r.data));if(!i)id=r.data.id;
  }
  assert.equal((await f.call("/admin/review",{id,action:"approve"})).status,200);
  assert.equal(f.row("SELECT points FROM users WHERE id='2'").points,0);
  assert.equal((await f.call("/admin/views",{id,views:5000,sampled_at:new Date().toISOString(),evidence:"Проверено"})).status,409);
  assert.equal(f.row("SELECT platform FROM submissions WHERE id='"+id+"'").platform,"youtube");
});

test("parent market spends only parent points, parent wheel is disabled and cross-track catalog access is rejected",async t=>{
  const f=fixture(t);await f.call("/track",{track:"parent"},2);await f.call("/me");
  f.db.exec("UPDATE users SET points=900 WHERE id='2'; UPDATE parent_wallets SET points=300 WHERE user_id='2'; UPDATE products SET stock=1 WHERE id='ozon'; INSERT INTO products(id,name,description,category,price,stock,track) VALUES('parent-gift','Подарок','Для родителей','certificate',100,1,'parent'); UPDATE parent_settings SET data=json_set(data,'$.wheel_enabled',json('true'))");
  assert.equal((await f.call("/redeem",{product_id:"ozon",expected_price:500},2)).status,409);
  const order=await f.call("/redeem",{product_id:"parent-gift",expected_price:100},2);
  assert.equal(order.status,200,JSON.stringify(order.data));
  assert.equal(f.row("SELECT points FROM parent_wallets WHERE user_id='2'").points,200);
  assert.equal(f.row("SELECT points FROM users WHERE id='2'").points,900);
  assert.equal((await f.call("/admin/orders",{id:order.data.id,status:"cancelled"})).status,404);
  assert.equal((await f.call("/admin/orders",{id:order.data.id,status:"cancelled"},1,randomUUID(),parentHeaders)).status,200);
  assert.equal(f.row("SELECT points FROM parent_wallets WHERE user_id='2'").points,300);
  const spin=await f.call("/spin",{expected_cost:50},2);assert.equal(spin.status,403);
  assert.equal(f.row("SELECT points FROM parent_wallets WHERE user_id='2'").points,300);
  assert.equal(f.row("SELECT points FROM users WHERE id='2'").points,900);
  const student=(await f.call("/admin/overview")).data, parent=(await f.call("/admin/overview",undefined,1,randomUUID(),parentHeaders)).data;
  assert.ok(student.all_products.every((p:any)=>p.track==='student'));assert.equal(parent.all_products.length,1);
  const saved=await f.call("/admin/settings",{...parent.settings,notice:"Родителям",top_videos:1,top_views:1},1,randomUUID(),parentHeaders);
  assert.equal(saved.status,200,JSON.stringify(saved.data));
  assert.notEqual((await f.call("/admin/overview")).data.settings.notice,"Родителям");
});

test("screenshots are authenticated, owned, bounded and required only for the chosen parent mission",async t=>{
  const f=fixture(t);await f.call("/track",{track:"parent"},2);await addParentMission(f,"screenshot-task","screenshot");
  const png=Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0c0AAAAASUVORK5CYII=","base64"));
  async function upload(bytes:Uint8Array,type="image/png") {
    const r=await worker.fetch(new Request("https://club.test/api/attachments",{method:"POST",headers:{Authorization:auth(2),"Content-Type":type,"Idempotency-Key":randomUUID()},body:bytes}),f.env);
    return {status:r.status,data:await r.json() as any};
  }
  assert.equal((await upload(new Uint8Array([1,2]),"image/svg+xml")).status,400);
  assert.equal((await upload(new Uint8Array(1048577))).status,413);
  const file=await upload(png);assert.equal(file.status,200,JSON.stringify(file.data));
  const get=(id:number)=>worker.fetch(new Request("https://club.test/api/attachments/"+file.data.id,{headers:{Authorization:auth(id)}}),f.env);
  assert.equal((await get(3)).status,404);assert.equal((await get(1)).status,404);
  assert.equal((await f.call("/submissions",{mission_id:"screenshot-task",confirmed:true},2)).status,409);
  await f.call("/track",{track:"parent"},3);
  assert.equal((await f.call("/submissions",{mission_id:"screenshot-task",confirmed:true,attachment_id:file.data.id},3)).status,409);
  assert.equal((await f.call("/submissions",{mission_id:"screenshot-task",confirmed:true,attachment_id:file.data.id},2)).status,201);
  const response=await get(1);assert.equal(response.status,200);assert.equal(response.headers.get("Cache-Control"),"private, no-store");
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()),png);
});

test("student period reset cannot spend parent balances, restock parent gifts or notify parents",async t=>{
  const f=fixture(t);await f.call("/me");await f.call("/track",{track:"parent"},2);
  f.db.exec("UPDATE users SET points=500 WHERE id='2'; UPDATE parent_wallets SET points=600 WHERE user_id='2'; INSERT INTO products(id,name,description,category,price,stock,track) VALUES('parent-tech','Gift','','tech',100,1,'parent'); INSERT INTO reset_events VALUES('period','2020-01-01','2019-01-01','scheduled','{\"parent-tech\":5}')");
  f.db.prepare("INSERT INTO operations(id,kind,actor,target,ref,data) VALUES('reset-test','reset','1','1','period','{}')").run();
  assert.equal(f.row("SELECT points FROM parent_wallets WHERE user_id='2'").points,600);
  assert.equal(f.row("SELECT stock FROM products WHERE id='parent-tech'").stock,1);
  assert.equal(f.row("SELECT count(*) n FROM notifications WHERE user_id='2'").n,0);
});

test("only owner grants/revokes admin access; reviewer and manager cannot escalate or change the owner",async t=>{
  const f=fixture(t);await f.call("/track",{track:"parent"},2);
  assert.equal((await f.call("/admin/access",{user_id:"2",access:"admin",expected_version:1,reason:"Сам себе доступ",owner:true},2)).status,403);
  assert.equal((await f.call("/admin/access",{user_id:"1",access:"member",expected_version:1,reason:"Отзыв владельца"})).status,403);
  const grant={user_id:"2",access:"moderator",expected_version:1,reason:"Проверка родительских работ"};
  const key=randomUUID();
  assert.equal((await f.call("/admin/access",grant,1,key,parentHeaders)).status,200);
  assert.equal((await f.call("/admin/access",grant,1,key,parentHeaders)).status,200);
  assert.equal(f.row("SELECT access_version FROM users WHERE id='2'").access_version,2);
  assert.equal(f.row("SELECT count(*) n FROM operations WHERE kind='role_change'").n,1);
  assert.equal((await f.call("/admin/overview",undefined,2)).status,200);
  assert.equal((await f.call("/admin/overview",undefined,2,randomUUID(),parentHeaders)).status,200);
  assert.equal((await f.call("/admin/access",undefined,2)).status,403);
  assert.equal((await f.call("/admin/settings",{},2)).status,403);
  assert.equal((await f.call("/admin/access",{...grant,access:"admin",expected_version:2},2)).status,403);
  assert.equal((await f.call("/admin/access",{...grant,access:"admin"})).status,409);
  assert.equal((await f.call("/admin/access",{...grant,access:"admin"},1,key)).status,409);
  assert.equal((await f.call("/admin/access",{...grant,access:"admin",expected_version:2})).status,200);
  assert.equal(f.row("SELECT can_manage FROM users WHERE id='2'").can_manage,1);
  const overview=await f.call("/admin/overview",undefined,2);
  assert.equal(overview.status,200);assert.ok(overview.data.users.length>0);
  assert.equal((await f.call("/admin/settings",{...overview.data.settings,notice:"Изменено администратором"},2)).status,200);
  assert.equal((await f.call("/admin/access",undefined,2)).status,403);
  assert.equal((await f.call("/admin/access",{...grant,user_id:"1",access:"admin",expected_version:1},2)).status,403);
  f.db.exec("UPDATE parent_wallets SET points=70 WHERE user_id='2'");
  assert.equal((await f.call("/admin/access",{...grant,access:"member",expected_version:3,reason:"Работа завершена"})).status,200);
  assert.equal((await f.call("/admin/overview",undefined,2)).status,403);
  assert.equal((await f.call("/admin/settings",{},2)).status,403);
  assert.equal((await f.call("/me",undefined,2)).data.user.points,70);
  assert.equal(f.row("SELECT can_manage FROM users WHERE id='2'").can_manage,0);
});

test("access roster searches all tracks, escapes wildcards and paginates beyond the participant dashboard",async t=>{
  const f=fixture(t);await f.call("/me");
  const insert=f.db.prepare("INSERT INTO users(id,name,username,track,role) VALUES(?,?,?,?,?)");
  for(let i=2;i<48;i++)insert.run(String(i),"Участник "+i,"person_"+i,i%2?"student":"parent","member");
  const first=(await f.call("/admin/access")).data;
  assert.equal(first.users.length,40);assert.equal(first.has_more,true);
  const second=(await f.call("/admin/access?offset=40")).data;
  assert.equal(second.users.length,7);assert.equal(second.has_more,false);
  assert.equal(new Set([...first.users,...second.users].map((u:any)=>u.id)).size,47);
  assert.equal([...first.users,...second.users].find((u:any)=>u.id==='1').owner,true);
  const found=(await f.call("/admin/access?q=2")).data.users;
  assert.equal(found.length,1);assert.equal(found[0].track,"parent");
  const username=(await f.call("/admin/access?q=%40person_47")).data.users;
  assert.equal(username.length,1);assert.equal(username[0].id,"47");
  assert.equal((await f.call("/admin/access?q=%25")).data.users.length,0);
  assert.equal((await f.call("/admin/access?offset=-1")).status,400);
  assert.equal((await f.call("/admin/access",{user_id:"999999",access:"moderator",expected_version:1,reason:"Новый сотрудник"})).status,404);
});

test("existing reviewer-admin roles never silently gain program management after migration",async t=>{
  const f=fixture(t);await f.call("/me",undefined,2);
  f.db.exec("UPDATE users SET role='admin' WHERE id='2'");
  assert.equal(f.row("SELECT can_manage FROM users WHERE id='2'").can_manage,0);
  assert.equal((await f.call("/admin/overview",undefined,2)).status,200);
  assert.deepEqual((await f.call("/admin/overview",undefined,2)).data.users,[]);
  assert.equal((await f.call("/admin/settings",{},2)).status,403);
  assert.equal((await f.call("/admin/access",undefined,2)).status,403);
});

test("parent reach bonus snapshots terms, waits 14 submission days, and settles only once without touching student points",async t=>{
  const f=fixture(t);await f.call("/track",{track:"parent"},2);
  const mission={id:"reach-parent",title:"История семьи",description:"Поделитесь впечатлениями",difficulty:"simple",base:60,bonus1:0,bonus2:0,bonus3:0,active:true,position:1,proof_type:"fact",platforms:[],reach_enabled:true,reach_terms:"До 150 баллов за охваты, итоги через 14 дней."};
  assert.equal((await f.call("/admin/missions",{...mission,reach_terms:""},1,randomUUID(),parentHeaders)).status,400);
  assert.equal((await f.call("/admin/missions",mission,1,randomUUID(),parentHeaders)).status,200);
  const key=randomUUID();
  assert.equal((await f.call("/submissions",{mission_id:mission.id,comment:"Семейная история",confirmed:true},2,key)).status,201);
  assert.equal((await f.call("/submissions",{mission_id:mission.id,confirmed:true},2)).data.error,"Вы уже отправляли решение на эту миссию. Поучаствуйте в других активностях!");
  assert.equal((await f.call("/admin/missions",{...mission,reach_enabled:false},1,randomUUID(),parentHeaders)).status,200);
  assert.equal(f.row(`SELECT reach_enabled FROM submissions WHERE id='${key}'`).reach_enabled,1);
  assert.equal(f.row(`SELECT reach_terms FROM submissions WHERE id='${key}'`).reach_terms,mission.reach_terms);
  const payload={id:key,amount:150,evidence:"Снимок статистики, 2000 просмотров"};
  assert.equal((await f.call("/admin/reach-bonus",payload,2,randomUUID(),parentHeaders)).status,403);
  assert.equal((await f.call("/admin/reach-bonus",payload,1,randomUUID(),parentHeaders)).status,409);
  assert.equal((await f.call("/admin/review",{id:key,action:"approve"},1,randomUUID(),parentHeaders)).status,200);
  assert.equal(f.row("SELECT points FROM parent_wallets WHERE user_id='2'").points,60);
  assert.equal((await f.call("/admin/reach-bonus",payload,1,randomUUID(),parentHeaders)).status,409);
  f.db.prepare("UPDATE submissions SET created_at='2020-01-01T00:00:00.000Z' WHERE id=?").run(key);
  const settle=randomUUID();
  assert.equal((await f.call("/admin/reach-bonus",payload,1,settle,parentHeaders)).status,200);
  assert.equal((await f.call("/admin/reach-bonus",payload,1,settle,parentHeaders)).status,200);
  assert.equal((await f.call("/admin/reach-bonus",payload,1,randomUUID(),parentHeaders)).status,409);
  assert.equal(f.row("SELECT points FROM parent_wallets WHERE user_id='2'").points,210);
  assert.equal(f.row("SELECT points FROM users WHERE id='2'").points,0);
  assert.equal(f.row("SELECT count(*) n FROM ledger WHERE label LIKE 'Бонус за охваты:%'").n,1);
  assert.equal((await f.call("/admin/reach-bonus",payload)).status,403);
});

test("parent reach zero outcome closes review, default missions reject bonuses and moderator cannot add them",async t=>{
  const f=fixture(t);await f.call("/track",{track:"parent"},2);
  f.db.exec("INSERT INTO missions(id,title,description,difficulty,base,bonus1,bonus2,bonus3,track,proof_type,reach_enabled,reach_terms) VALUES('reach-zero','Миссия','Условия','simple',10,0,0,0,'parent','fact',1,'Бонус по охватам после проверки'),('no-reach','Миссия','Условия','simple',10,0,0,0,'parent','fact',0,'')");
  for(const id of ['reach-zero','no-reach']){
    const key=randomUUID();await f.call("/submissions",{mission_id:id,confirmed:true},2,key);
    await f.call("/admin/review",{id:key,action:"approve"},1,randomUUID(),parentHeaders);
    f.db.prepare("UPDATE submissions SET created_at='2020-01-01T00:00:00.000Z' WHERE id=?").run(key);
    const payload={id:key,amount:0,evidence:"Условия бонуса пока не достигнуты"};
    f.db.exec("UPDATE users SET role='moderator' WHERE id='2'");
    assert.equal((await f.call("/admin/reach-bonus",payload,2,randomUUID(),parentHeaders)).status,403);
    assert.equal((await f.call("/admin/reach-bonus",{...payload,amount:-1},1,randomUUID(),parentHeaders)).status,400);
    assert.equal((await f.call("/admin/reach-bonus",payload,1,randomUUID(),parentHeaders)).status,id==='reach-zero'?200:409);
    if(id==='reach-zero')assert.equal((await f.call("/admin/reach-bonus",payload,1,randomUUID(),parentHeaders)).status,409);
  }
  assert.equal(f.row("SELECT points FROM parent_wallets WHERE user_id='2'").points,20);
});

test("mission deadlines close new entries, archiving preserves participants and review",async t=>{
 const f=fixture(t);await f.call("/track",{track:"parent"},2);
 const mission={id:"closing",title:"Миссия",description:"Условия",difficulty:"simple",base:20,bonus1:0,bonus2:0,bonus3:0,active:true,position:1,proof_type:"fact",platforms:[],deadline:"2020-01-01T00:00:00Z"};
 assert.equal((await f.call("/admin/missions",mission,1,randomUUID(),parentHeaders)).status,200);
 assert.equal((await f.call("/submissions",{mission_id:"closing",confirmed:true},2)).status,409);
 assert.equal((await f.call("/admin/missions",{...mission,deadline:null},1,randomUUID(),parentHeaders)).status,200);
 const key=randomUUID();assert.equal((await f.call("/submissions",{mission_id:"closing",confirmed:true},2,key)).status,201);
 const row=f.row("SELECT * FROM missions WHERE id='closing'");const archive=randomUUID();
 assert.equal((await f.call("/admin/mission-archive",{id:row.id,version:row.version},2,archive,parentHeaders)).status,403);
 assert.equal((await f.call("/admin/mission-archive",{id:row.id,version:row.version},1,archive,parentHeaders)).status,200);
 assert.equal((await f.call("/admin/mission-archive",{id:row.id,version:row.version},1,archive,parentHeaders)).status,200);
 assert.equal((await f.call("/admin/mission-participants?id=closing",undefined,1,randomUUID(),parentHeaders)).data.submissions[0].user_id,"2");
 assert.equal((await f.call("/admin/mission-participants?id=closing")).status,404);
 assert.equal((await f.call("/admin/review",{id:key,action:"approve"},1,randomUUID(),parentHeaders)).status,200);
 assert.equal(f.row("SELECT points FROM parent_wallets WHERE user_id='2'").points,20);
 assert.equal((await f.call("/admin/missions",mission,1,randomUUID(),parentHeaders)).status,409);
});

test("notification templates are separate, versioned and frozen on enqueue; broadcasts retry once and never send automatically in request",async t=>{
 const f=fixture(t);await f.call("/track",{track:"parent"},2);await f.call("/track",{track:"student"},3);await f.call("/me");
 const template={event:"approved",version:1,body:"Миссия {mission}: +{points}. {details}"};
 assert.equal((await f.call("/admin/notification-template",template,2,randomUUID(),parentHeaders)).status,403);
 assert.equal((await f.call("/admin/notification-template",template,1,randomUUID(),parentHeaders)).status,200);
 assert.equal((await f.call("/admin/notification-template",template,1,randomUUID(),parentHeaders)).status,409);
 f.db.exec("INSERT INTO missions(id,title,description,difficulty,base,bonus1,bonus2,bonus3,track,proof_type) VALUES('notify','Миссия семьи','Условия','simple',40,0,0,0,'parent','fact')");
 const key=randomUUID();await f.call("/submissions",{mission_id:'notify',confirmed:true},2,key);
 await f.call("/admin/review",{id:key,action:"approve"},1,randomUUID(),parentHeaders);
 const message=f.row("SELECT text FROM notifications WHERE event='approved'").text;
 assert.match(message,/Миссия семьи: \+40/);
 await f.call("/admin/notification-template",{...template,version:2,body:"Новый текст"},1,randomUUID(),parentHeaders);
 assert.equal(f.row("SELECT text FROM notifications WHERE event='approved'").text,message);
 assert.equal(f.row("SELECT body FROM notification_templates WHERE event='approved' AND track='student'").body,"");
 assert.equal((await f.call("/admin/broadcast",{audience:'all',text:'Привет!',confirmed:false})).status,400);
 const broadcast=randomUUID(),payload={audience:'parent',text:'Новости для родителей',confirmed:true};
 assert.equal((await f.call("/admin/broadcast",payload,2)).status,403);
 assert.equal((await f.call("/admin/broadcast",payload,1,broadcast,parentHeaders)).status,200);
 assert.equal((await f.call("/admin/broadcast",payload,1,broadcast,parentHeaders)).status,200);
 assert.equal(f.row(`SELECT count(*) n FROM notifications WHERE op_id='${broadcast}'`).n,1);
 assert.equal(f.row(`SELECT user_id,sent_at FROM notifications WHERE op_id='${broadcast}'`).user_id,'2');
 assert.equal(f.row(`SELECT sent_at FROM notifications WHERE op_id='${broadcast}'`).sent_at,null);
 const all=randomUUID();await f.call('/admin/broadcast',{...payload,audience:'all'},1,all);
 assert.equal(f.row(`SELECT count(*) n FROM notifications WHERE op_id='${all}'`).n,3);
});

test("catalog supports parent gift kinds; photo uploads enforce management, MIME and track, photos publish with catalog only",async t=>{
 const f=fixture(t);await f.call('/me');await f.call('/track',{track:'parent'},2);
 const png=Uint8Array.from([137,80,78,71,13,10,26,10,1]);
 async function upload(id:number,key:string,mime='image/png') {return worker.fetch(new Request('https://club.test/api/admin/catalog-image',{method:'POST',headers:{Authorization:auth(id),'Content-Type':mime,'Idempotency-Key':key,'X-Admin-Track':'parent'},body:png}),f.env);}
 assert.equal((await upload(2,randomUUID())).status,403);
 assert.equal((await upload(1,randomUUID(),'image/svg+xml')).status,400);
 const image=randomUUID();assert.equal((await upload(1,image)).status,200);
 const gift={id:'merch',name:'Футболка',description:'Подарок клуба',category:'certificate',kind:'merch',price:100,stock:1,min_videos:0,active:true,image_id:image};
 assert.equal((await f.call('/admin/products',gift,1,randomUUID(),parentHeaders)).status,200);
 const publicImage=await worker.fetch(new Request('https://club.test/api/catalog-images/'+image),f.env);assert.equal(publicImage.status,200);assert.equal((await publicImage.arrayBuffer()).byteLength,png.length);
 assert.equal((await f.call('/admin/products',{...gift,id:'wrong',kind:'other'})).status,400);
 assert.equal(f.row("SELECT kind FROM products WHERE id='merch'").kind,'merch');
 f.db.exec("UPDATE products SET active=0 WHERE id='merch'");
 assert.equal((await worker.fetch(new Request('https://club.test/api/catalog-images/'+image),f.env)).status,404);
});

test("mission participation includes every attempt and stays private to the participant and track", async t => {
  const f = fixture(t);
  await f.call("/track", {track:"student"}, 2);
  const submit = (video: string) => f.call("/submissions", {
    mission_id:"trend", url:"https://www.tiktok.com/@qa/video/" + video,
    published_at:new Date().toISOString(), confirmed:true,
  }, 2);
  for (const [video, action] of [["12345","approve"], ["12346","reject"], ["12347","pending"]]) {
    const submission = await submit(video);
    assert.equal(submission.status, 201);
    if (action !== "pending")
      assert.equal((await f.call("/admin/review", {id:submission.data.id, action, reason:"Уточнить ссылку"})).status, 200);
  }
  const me = (await f.call("/me", undefined, 2)).data;
  assert.deepEqual(me.mission_participation, [{mission_id:"trend", approved:1, pending:1, rejected:1}]);
  assert.deepEqual(me.completed_missions, [{mission_id:"trend"}]);
  assert.deepEqual((await f.call("/me", undefined, 3)).data.mission_participation, []);
  f.db.exec("UPDATE users SET track='parent' WHERE id='2'");
  assert.deepEqual((await f.call("/me", undefined, 2)).data.mission_participation, []);
});

test("parent reach uses snapshotted tiers, records the measured count and keeps level progress after exchanges", async t => {
  const f=fixture(t);
  await f.call("/track",{track:"parent"},2);
  const admin=(path:string,data?:any,key=randomUUID())=>f.call(path,data,1,key,parentHeaders);
  const mission={id:"tier-parent",title:"Охваты",description:"Условия",difficulty:"simple",base:950,
    bonus1:25,bonus2:75,bonus3:180,active:true,position:1,proof_type:"fact",reach_enabled:true,reach_table:true};
  assert.equal((await admin("/admin/missions",mission)).status,200);
  const submission=await f.call("/submissions",{mission_id:mission.id,confirmed:true},2);
  const id=submission.data.id;
  assert.equal((await admin("/admin/missions",{...mission,bonus2:300})).status,200);
  assert.equal((await admin("/admin/review",{id,action:"approve"})).status,200);
  const result={id,reach_count:2000,amount:9000,evidence:"Снимок охватов"};
  assert.equal((await admin("/admin/reach-bonus",result)).status,409);
  f.db.prepare("UPDATE submissions SET created_at='2020-01-01T00:00:00.000Z' WHERE id=?").run(id);
  assert.equal((await admin("/admin/reach-bonus",{...result,reach_count:-1})).status,400);
  const key=randomUUID();
  assert.equal((await admin("/admin/reach-bonus",result,key)).data.amount,75);
  assert.equal((await admin("/admin/reach-bonus",result,key)).data.amount,75);
  assert.equal((await admin("/admin/reach-bonus",result)).status,409);
  assert.equal(f.row("SELECT reach_count FROM submissions WHERE mission_id='tier-parent'").reach_count,2000);
  f.db.exec("INSERT INTO products(id,name,description,category,price,stock,track) VALUES('parent-level-gift','Подарок','','certificate',500,1,'parent')");
  const exchange=await f.call("/redeem",{product_id:"parent-level-gift",expected_price:500},2);
  assert.equal(exchange.status,200);
  assert.equal((await f.call("/me",undefined,2)).data.user.points,525);
  assert.equal((await admin("/admin/orders",{id:exchange.data.id,status:"cancelled"})).status,200);
  assert.equal((await f.call("/me",undefined,2)).data.parent_earned,1025);
  assert.equal((await f.call("/me")).data.parent_earned,null);
});

test("roster search folds Cyrillic, exports all pages and gates special data by permissions and track", async t => {
  const f=fixture(t);
  await f.call("/track",{track:"parent"},2);
  await f.call("/track",{track:"student"},3);
  await f.call("/me",undefined,4);
  f.db.exec("UPDATE users SET name='АлЁна [Клуб]' WHERE id='2'; UPDATE users SET role='moderator' WHERE id='4'");
  for(let n=100;n<205;n++) f.db.prepare("INSERT INTO users(id,name,track,track_chosen) VALUES(?,?,'student',1)").run(String(n),"Участник "+n);
  const search=await f.call("/admin/participants?scope=parent&q="+encodeURIComponent("алёна [клуб]"));
  assert.equal(search.status,200);
  assert.deepEqual(search.data.users.map((r:any)=>r.id),["2"]);
  const first=await f.call("/admin/participants?scope=student");
  const second=await f.call("/admin/participants?scope=student&after="+first.data.next);
  assert.equal(first.data.users.length,100);
  assert.equal(second.data.users.length,6);
  assert.equal(new Set([...first.data.users,...second.data.users].map((r:any)=>r.id)).size,106);
  const all=await f.call("/admin/participants?scope=all");
  const rest=await f.call("/admin/participants?scope=all&after="+all.data.next);
  assert.ok([...all.data.users,...rest.data.users].some((u:any)=>u.id==="2"));
  assert.equal((await f.call("/admin/participants?scope=all",undefined,4)).status,403);
  const archived=await f.call("/admin/mission-participants?id=trend&after=");
  assert.equal(archived.status,200);
  assert.deepEqual(archived.data.submissions,[]);
  assert.equal((await f.call("/admin/mission-participants?id=trend&after=",undefined,4)).status,403);
  assert.equal((await f.call("/admin/mission-participants?id=trend&after=",undefined,1,randomUUID(),parentHeaders)).status,404);
});

test("admin list sorting and audit filters stay track-bound and do not expose exchanges to moderators", async t => {
  const f=fixture(t);
  await f.call("/track",{track:"student"},2);
  await f.call("/me",undefined,3);
  f.db.exec("UPDATE users SET role='moderator' WHERE id='3'; INSERT INTO orders(id,user_id,product_id,product_name,price,created_at,status,track) VALUES('old','2','ozon','Старый',500,'2020-01-01','processing','student'),('new','2','ozon','Новый',500,'2021-01-01','pending','student')");
  const oldest=await f.call("/admin/activity?list=orders&order=oldest");
  const newest=await f.call("/admin/activity?list=orders&order=recent");
  assert.deepEqual(oldest.data.entries.map((o:any)=>o.id),["old","new"]);
  assert.deepEqual(newest.data.entries.map((o:any)=>o.id),["new","old"]);
  assert.equal((await f.call("/admin/activity?list=orders&status=pending")).data.entries.length,1);
  assert.equal((await f.call("/admin/activity?list=orders",undefined,3)).status,403);
  assert.deepEqual((await f.call("/admin/activity?list=orders",undefined,1,randomUUID(),parentHeaders)).data.entries,[]);
  assert.equal((await f.call("/admin/orders",{id:"new",status:"processing"})).status,200);
  const audit=(await f.call("/admin/audit?category=market")).data.operations;
  assert.equal(audit[0].subject,"Новый");
  assert.equal(audit[0].kind,"order_update");
  assert.deepEqual((await f.call("/admin/audit?category=market",undefined,3)).data.operations,[]);
});

test("catalog retries and concurrent edits record only committed changes", async t => {
  const f = fixture(t);
  const old = f.row("SELECT * FROM missions WHERE id='trend'");
  const payload = { ...old, title:"Первое обновление" };
  const key = randomUUID();
  await Promise.all([f.call("/admin/missions",payload,1,key),f.call("/admin/missions",payload,1,key)])
    .then(results => assert.deepEqual(results.map(r=>r.status),[200,200]));
  assert.equal(f.row("SELECT version FROM missions WHERE id='trend'").version,old.version+1);
  assert.equal((await f.call("/admin/missions",{...payload,title:"Устаревшая форма"})).status,409);
  assert.equal(f.row("SELECT count(*) n FROM operations WHERE kind='mission_update'").n,1);
  assert.equal(f.row("SELECT title FROM missions WHERE id='trend'").title,payload.title);

  const gift = f.row("SELECT * FROM products WHERE id='ozon'");
  const changed = await f.call("/admin/products",{...gift,stock:5});
  assert.equal(changed.status,200);
  assert.equal((await f.call("/admin/products",{...gift,stock:9})).status,409);
  assert.equal(f.row("SELECT stock FROM products WHERE id='ozon'").stock,5);
  assert.equal(f.row("SELECT count(*) n FROM operations WHERE kind='product_update'").n,1);
});

test("photo upload retries remain successful under concurrency and at the daily quota", async t => {
  const f=fixture(t);
  await f.call("/track",{track:"parent"},2);
  const bytes=Uint8Array.of(137,80,78,71,13,10,26,10,0);
  const upload=(key:string, id=2)=>worker.fetch(new Request("https://club.test/api/attachments",{
    method:"POST",headers:{Authorization:auth(id),"Content-Type":"image/png","Idempotency-Key":key},
    body:bytes,
  }),f.env);
  for(let n=0;n<29;n++) f.db.prepare("INSERT INTO attachments(id,user_id,track,mime,size,bytes) VALUES(?,'2','parent','image/png',?,?)").run(String(n),bytes.length,bytes);
  const key=randomUUID();
  assert.deepEqual((await Promise.all([upload(key),upload(key)])).map(r=>r.status),[200,200]);
  assert.equal((await upload(randomUUID())).status,429);
  assert.equal((await upload(key)).status,200);
  await f.call("/track",{track:"parent"},3);
  assert.equal((await upload(key,3)).status,409);
  assert.equal(f.row("SELECT count(*) n FROM attachments").n,30);
});

test("reset scheduling is idempotent through concurrent retries and after cancellation", async t => {
  const f=fixture(t);
  await f.call("/track",{track:"student"},2);
  await f.call("/track",{track:"parent"},3);
  const key=randomUUID();
  const input={due_at:new Date(Date.now()+6*86400000).toISOString(),restock:{}};
  const attempts = await Promise.all([
    f.call("/admin/resets",input,1,key),
    f.call("/admin/resets",input,1,key),
  ]);
  assert.deepEqual(attempts.map(r=>r.status),[200,200]);
  assert.deepEqual(attempts[0].data,attempts[1].data);
  const id=attempts[0].data.id;
  assert.equal(f.row("SELECT count(*) n FROM reset_events").n,1);
  assert.equal(f.row("SELECT count(*) n FROM notifications WHERE user_id='2'").n,1);
  assert.equal(f.row("SELECT count(*) n FROM notifications WHERE user_id='3'").n,0);
  assert.equal((await f.call("/admin/resets/cancel",{id})).status,200);
  const retry=await f.call("/admin/resets",input,1,key);
  assert.deepEqual(retry.data,{id});
  assert.equal(f.row("SELECT status FROM reset_events").status,"cancelled");
  assert.equal(f.row("SELECT count(*) n FROM operations WHERE kind='reset_schedule'").n,1);
  assert.equal((await f.call("/admin/adjust",{user_id:"2",currency:"points",amount:5,reason:"Тест"},1,key)).status,409);
});

test("scheduled reset completes once and uses an internal operation ID", async t => {
  const f=fixture(t);
  await f.call("/me");
  await f.call("/track",{track:"student"},2);
  f.db.exec(`UPDATE users SET points=123 WHERE id='2';
    INSERT INTO reset_events(id,due_at,announced_at,restock)
    VALUES('period-fixture','2020-01-10','2020-01-01','{"airpods":2}');`);
  const stock=f.row("SELECT stock FROM products WHERE id='airpods'").stock;
  f.env.BOT_TOKEN=undefined;
  await scheduled(f.env);
  await scheduled(f.env);
  assert.equal(f.row("SELECT status FROM reset_events").status,"completed");
  assert.equal(f.row("SELECT points FROM users WHERE id='2'").points,0);
  assert.equal(f.row("SELECT stock FROM products WHERE id='airpods'").stock,stock+2);
  assert.equal(f.row("SELECT count(*) n FROM operations WHERE kind='reset'").n,1);
  assert.equal(f.row("SELECT id FROM operations WHERE kind='reset'").id,"system:reset:period-fixture");
});
