import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:net";
import { createServer as createHttpsServer } from "node:https";
import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scheduled } from "../src/server/index.ts";
import { database, migrate } from "../vps/database.mjs";
import { checkTelegram, telegramTransport } from "../vps/telegram.mjs";

const token = "TEST_ONLY_TOKEN";
const target = "api.telegram.org";
function queue(t: any) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrate(db);
  db.exec(`INSERT INTO users(id,name) VALUES ('1','Student'),('2','Parent');
    INSERT INTO notifications(user_id,text,track,event) VALUES
    ('1','Статус','student','approved'),('2','Рассылка','parent','broadcast')`);
  return db;
}

test("VPS without TELEGRAM_PROXY keeps the direct delivery path", async t => {
  const db = queue(t);
  const calls:string[] = [];
  t.mock.method(globalThis,"fetch",async (url:string) => {
    calls.push(url);
    return Response.json({ok:true});
  });
  for (const raw of [undefined, "", "   "]) {
    const transport = telegramTransport(raw);
    assert.equal(transport,undefined);
    db.exec("UPDATE notifications SET sent_at=NULL");
    await scheduled({DB:database(db), BOT_TOKEN:token, telegramFetch:transport?.send} as any);
  }
  assert.equal(calls.length,6);
  assert.ok(calls.every(url=>url==="https://"+target+"/bot"+token+"/sendMessage"));
});

test("bad proxy configuration fails closed without disclosing the URL", () => {
  for (const raw of [
    "https://private:secret@bad.invalid:1080", "socks5h://private:secret@bad.invalid",
    "socks5h://private:%GG@bad.invalid:1080", "socks5h://private:secret@bad.invalid:99999",
    "socks5h://private@bad.invalid:1080", "socks5h://private:secret@bad.invalid:1080/path",
  ]) assert.throws(()=>telegramTransport(raw),(err:any)=>
    err.message.startsWith("Invalid TELEGRAM_PROXY") && !/private|secret|bad\.invalid|%GG/.test(err.stack) && !err.cause);
});

// The test process trusts a temporary, local certificate only for this test.
// The SOCKS mock never forwards traffic to the Internet.
function localTelegram(t:any, messages:any[]) {
  const dir=mkdtempSync(join(tmpdir(),"telegram-proxy-"));
  const old=getCACertificates("default");
  t.after(()=>{setDefaultCACertificates(old);rmSync(dir,{recursive:true,force:true});});
  const gitSSL = "C:/Program Files/Git/usr/bin/openssl.exe";
  const ssl = process.platform==="win32" && existsSync(gitSSL) ? gitSSL : "openssl";
  writeFileSync(join(dir,"test.cnf"),"[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=ext\n[dn]\nCN="+target+"\n[ext]\nsubjectAltName=DNS:"+target+"\nbasicConstraints=CA:TRUE\n");
  execFileSync(ssl,["req","-new","-x509","-newkey","rsa:2048","-nodes","-days","1",
    "-config","test.cnf","-keyout","key.pem","-out","cert.pem"],{cwd:dir,stdio:"pipe"});
  const cert=readFileSync(join(dir,"cert.pem"),"utf8");
  setDefaultCACertificates([...old,cert]);
  return createHttpsServer({cert,key:readFileSync(join(dir,"key.pem"))},async(req,res)=>{
    if (req.url === "/bot"+token+"/getMe") return res.end('{"ok":true,"result":{"username":"demo_bot"}}');
    const parts=[];
    for await(const part of req) parts.push(part);
    messages.push([req.method,req.headers.host,req.url,JSON.parse(Buffer.concat(parts).toString())]);
    res.writeHead(200,{"content-type":"application/json"});
    res.end('{"ok":true}');
  });
}

test("SOCKS5 authentication, remote DNS, TLS and both message types; no fallback if rejected", async t => {
  const db=queue(t), messages:any[]=[], destinations:string[]=[], credentials:string[]=[];
  const https=localTelegram(t,messages);
  let reject=false, direct=0;
  t.mock.method(globalThis,"fetch",async()=>{direct++;throw Error("unexpected direct request");});
  const proxy=createServer(socket=>{
    socket.on("error",()=>{});
    socket.once("data",hello=>{
      assert.equal(hello[0],5);
      assert.ok(hello.subarray(2).includes(2));
      socket.write(Buffer.from([5,2]));
      socket.once("data",auth=>{
        const offset=2+auth[1];
        credentials.push(auth.subarray(2,offset).toString()+":"+auth.subarray(offset+1).toString());
        if(reject) return socket.end(Buffer.from([1,1]));
        socket.write(Buffer.from([1,0]));
        socket.once("data",connect=>{
          assert.deepEqual([...connect.subarray(0,4)],[5,1,0,3]);
          destinations.push(connect.subarray(5,5+connect[4]).toString()+":"+connect.readUInt16BE(5+connect[4]));
          socket.write(Buffer.from([5,0,0,1,127,0,0,1,0,0]));
          https.emit("connection",socket);
        });
      });
    });
  });
  await new Promise<void>(resolve=>proxy.listen(0,"127.0.0.1",resolve));
  t.after(()=>{https.closeAllConnections();proxy.close();});
  const port=(proxy.address() as any).port;
  const proxyUrl="socks5h://demo%40user:p%40ss%3A%23%24@127.0.0.1:"+port;
  const config={BOT_TOKEN:token,BOT_USERNAME:"Demo_Bot",TELEGRAM_PROXY:proxyUrl};
  assert.deepEqual(await checkTelegram(config),{ok:true,message:"Telegram OK (SOCKS5)"});
  assert.equal((await checkTelegram({...config,BOT_USERNAME:"another_bot"})).ok,false);
  async function deliver(){
    const transport=telegramTransport(proxyUrl)!;
    try {
      await scheduled({DB:database(db),BOT_TOKEN:token,telegramFetch:transport.send} as any);
    } finally {await transport.close();}
  }
  await deliver();
  assert.ok(destinations.length>0 && destinations.every(d=>d===target+":443"));
  assert.ok(credentials.every(v=>v==="demo@user:p@ss:#$"));
  assert.deepEqual(messages,["Статус","Рассылка"].map((text,i)=>
    ["POST",target,"/bot"+token+"/sendMessage",{chat_id:String(i+1),text}]));
  assert.equal(db.prepare("SELECT count(*) n FROM notifications WHERE sent_at IS NOT NULL").get()?.n,2);
  reject=true;
  const rejected=await checkTelegram(config);
  assert.equal(rejected.ok,false);
  assert.doesNotMatch(rejected.message,/TEST_ONLY_TOKEN|127\.0\.0\.1|demo|p@ss/);
  db.exec("UPDATE notifications SET sent_at=NULL");
  await deliver();
  assert.equal(direct,0);
  assert.equal(messages.length,2);
  assert.equal(db.prepare("SELECT count(*) n FROM notifications WHERE error='network' AND attempts=1 AND sent_at IS NULL AND next_attempt_at>''").get()?.n,2);
});
