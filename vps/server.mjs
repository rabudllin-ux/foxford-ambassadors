import { existsSync } from "node:fs";
import { scheduled } from "../src/server/index.ts";
import { storage, database } from "./database.mjs";
import { httpServer, publicUrl } from "./http.mjs";
import { telegramTransport } from "./telegram.mjs";

process.umask(0o077);
const {BOT_TOKEN, BOT_USERNAME, OWNER_TELEGRAM_ID, APP_URL} = process.env;
if (!BOT_TOKEN?.trim() || !/^[a-z0-9_]{5,32}$/i.test(BOT_USERNAME || "") || !/^[1-9]\d{0,15}$/.test(OWNER_TELEGRAM_ID || ""))
  throw Error("Set BOT_TOKEN, BOT_USERNAME (without @) and OWNER_TELEGRAM_ID");
const url = publicUrl(APP_URL);
const telegram = telegramTransport(process.env.TELEGRAM_PROXY);
const store = storage();
const db = store.connect();
const env = {BOT_TOKEN, BOT_USERNAME, OWNER_TELEGRAM_ID, DB:database(db), telegramFetch:telegram?.send};
const paused = () => existsSync(store.marker);
const server = httpServer(url, env, paused);
let job, copying, stopping = false;
function tick() {
  if (stopping || paused()) return;
  if (!copying) copying = store.daily().catch(e => console.error("Daily backup failed",e.code || e.name))
    .finally(() => { copying = undefined; });
  if (!job) job = scheduled(env).catch(e => console.error("Scheduler failed",e.code || e.name))
    .finally(() => { job = undefined; });
}
const timer = setInterval(tick, 300000);
server.listen(3000, "0.0.0.0", () => {
  console.log("Foxford listening on port 3000 at", url.pathname);
  tick();
});
async function stop() {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  await Promise.all([new Promise(resolve => server.close(resolve)),job,copying]);
  await telegram?.close();
  db.close();
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
