import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readdirSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac, randomUUID } from "node:crypto";
import { database, migrate, storage } from "../vps/database.mjs";
import { httpServer, limiter, publicUrl } from "../vps/http.mjs";

function setup(t: any) {
  const root = mkdtempSync(join(tmpdir(),"club-vps-"));
  const backups = join(root,"backups");
  const store = storage(join(root,"data"), backups);
  const db = store.connect();
  t.after(() => {
    if (db.isOpen) db.close();
    rmSync(root,{recursive:true,force:true});
  });
  return {root, store, db, backups};
}

test("VPS sqlite upgrades are atomic, ordered and survive reopening", async t => {
  const {root,store,db} = setup(t);
  const migrations = join(root,"migrations");
  cpSync(new URL("../migrations/",import.meta.url),migrations,{recursive:true});
  const count = () => db.prepare("SELECT count(*) n FROM d1_migrations").get().n;
  const before = count();
  assert.ok(before >= 14);
  writeFileSync(join(migrations,"9001_ok.sql"),"UPDATE settings SET version=77");
  writeFileSync(join(migrations,"9002_fail.sql"),"SELECT * FROM no_such_table");
  assert.throws(() => migrate(db,migrations),/no_such_table/);
  assert.equal(count(),before);
  assert.notEqual(db.prepare("SELECT version FROM settings").get().version,77);
  writeFileSync(join(migrations,"9002_fail.sql"),"UPDATE settings SET version=version+1");
  migrate(db,migrations);
  migrate(db,migrations);
  assert.equal(count(),before+2);
  assert.equal(db.prepare("SELECT version FROM settings").get().version,78);
  db.close();
  assert.throws(() => store.connect(), /Incompatible migration/);
});

test("VPS verified snapshots restore balances and binary files, reject bad files, rotate only daily", async t => {
  const {store,db,backups} = setup(t);
  db.exec("INSERT INTO users(id,name,points) VALUES('42','Ученик',55); CREATE TABLE proofs(b BLOB); INSERT INTO proofs VALUES (X'010203')");
  await store.snapshot("keep.sqlite");
  await assert.rejects(store.snapshot("../test.sqlite"));
  await assert.rejects(store.snapshot("keep.sqlite"));
  for (let day=1;day<=9;day++) await store.daily(new Date(Date.UTC(2026,1,day)));
  assert.equal(readdirSync(backups).length,8);
  db.exec("UPDATE users SET points=23; DELETE FROM proofs");
  db.close();
  writeFileSync(join(backups,"bad.sqlite"),"bad data");
  await assert.rejects(store.snapshot("bad.sqlite",true));
  const intact = store.connect();
  assert.equal(intact.prepare("SELECT points FROM users WHERE id='42'").get().points,23);
  intact.close();
  await store.snapshot("keep.sqlite",true);
  const fresh = store.connect();
  try {
    assert.equal(fresh.prepare("SELECT points FROM users WHERE id='42'").get().points,55);
    assert.equal(fresh.prepare("SELECT hex(b) AS b FROM proofs").get().b,"010203");
  } finally { fresh.close(); }
});

test("VPS config rejects invalid prefixes and separates per-account quotas", async () => {
  assert.equal(publicUrl("https://example.com").pathname,"/");
  assert.equal(publicUrl("https://example.com/a/b").pathname,"/a/b/");
  for (const url of ["http://example.com","https://example.com//","https://example.com/a?b","https://example.com/a%22","https://user@example.com"]) assert.throws(()=>publicUrl(url));
  const rate = limiter();
  assert.ok((await rate.limit({key:"one",delta:240})).success);
  assert.ok(!(await rate.limit({key:"one"})).success);
  assert.ok((await rate.limit({key:"two"})).success);
});

const token = "TEST_ONLY_TOKEN";
function auth(id:number) {
  const params = new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id,first_name:"VPS Test"})});
  const payload = [...params].map(([k,v])=>k+"="+v).join("\n");
  const key = createHmac("sha256","WebAppData").update(token).digest();
  params.set("hash",createHmac("sha256",key).update(payload).digest("hex"));
  return "tma "+params;
}

for (const prefix of ["/","/foxford-ambassadors/","/demo/club/"]) test("VPS HTTP + Telegram, static and maintenance at "+prefix, async t => {
  const {db,root} = setup(t);
  const assets = join(root,"assets");
  mkdirSync(assets);
  writeFileSync(join(root,"index.html"),'<head><script src="./assets/main.js"></script></head>');
  writeFileSync(join(assets,"main.js"),"ok");
  let hold = false;
  const origin = "https://example.com";
  const server = httpServer(publicUrl(origin+prefix),{DB:database(db), BOT_TOKEN:token, OWNER_TELEGRAM_ID:"1",BOT_USERNAME:"test_bot"},()=>hold,root);
  await new Promise<void>(resolve => server.listen(0,"127.0.0.1",resolve));
  try {
    const host = "http://127.0.0.1:"+server.address().port;
    const url = host+prefix;
    if (prefix !== "/") {
      assert.equal((await fetch(host+"/api/health")).status,404);
      const redirect = await fetch(url.slice(0,-1)+"?start=1",{redirect:"manual"});
      assert.equal(redirect.headers.get("location"),prefix+"?start=1");
    }
    for (const path of ["","admin","app/missions","app/market"]) {
      const r = await fetch(url+path);
      assert.equal(r.status,200);
      assert.ok((await r.text()).includes('<base href="'+prefix+'">'));
      assert.ok(r.headers.has("content-security-policy"));
    }
    assert.equal(await (await fetch(url+"assets/main.js")).text(),"ok");
    assert.equal((await fetch(url+"data/club.sqlite")).status,404);
    assert.equal((await fetch(url+"api/admin/overview")).status,401);
    const headers = {origin,authorization:auth(2),"idempotency-key":randomUUID()};
    const post = {method:"POST",headers,body:JSON.stringify({track:"parent"})};
    assert.equal((await fetch(url+"api/track",{...post,headers:{...headers,origin:"https://other.invalid"}})).status,403);
    assert.equal((await fetch(url+"api/track",post)).status,200);
    assert.equal((await fetch(url+"api/admin/overview",{headers})).status,403);
    assert.equal((await fetch(url+"api/admin/overview",{headers:{...headers,authorization:auth(1),"x-admin-track":"parent"}})).status,200);
    const png = Buffer.from([137,80,78,71,13,10,26,10,1,2,3]);
    const upload = {...post,headers:{...headers,"content-type":"image/png"},body:png};
    assert.equal((await fetch(url+"api/attachments",{...upload,body:Buffer.alloc(1048577)})).status,413);
    const result = await fetch(url+"api/attachments",upload);
    assert.equal(result.status,200);
    const file = url+"api/attachments/"+(await result.json()).id;
    assert.deepEqual(Buffer.from(await (await fetch(file,{headers})).arrayBuffer()),png);
    hold = true;
    assert.equal((await fetch(url+"api/track",post)).status,503);
    assert.ok((await (await fetch(url+"api/health")).json()).ok);
  } finally { await new Promise(resolve=>server.close(resolve)); }
});
