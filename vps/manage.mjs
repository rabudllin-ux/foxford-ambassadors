import { existsSync, writeFileSync, unlinkSync, readFileSync } from "node:fs";
import { storage } from "./database.mjs";
import { publicUrl } from "./http.mjs";
import { checkTelegram } from "./telegram.mjs";

process.umask(0o077);
const [cmd, name] = process.argv.slice(2);
const store = storage();
if (cmd === "telegram-check") {
  const result = await checkTelegram(process.env);
  console.log(result.message);
  if (!result.ok) process.exitCode = 1;
} else if (cmd === "health") {
  const path = publicUrl(process.env.APP_URL).pathname;
  const response = await fetch("http://127.0.0.1:3000" + path + "api/health",{signal:AbortSignal.timeout(3000)});
  const status = await response.json();
  if (!status.ok || !status.telegram_ready) throw Error("Unhealthy");
} else if (cmd === "backup" || cmd === "hold") {
  if (cmd === "hold" && existsSync(store.marker)) throw Error("Already in maintenance");
  await store.snapshot(name);
  if (cmd === "hold") writeFileSync(store.marker,name,{flag:"wx"});
  console.log("Verified backup:", name);
} else if (cmd === "restore") {
  if (process.argv[4] !== "--offline") throw Error("Stop the service first and confirm with --offline");
  await store.snapshot(name, true);
  console.log("Restored:", name);
} else if (cmd === "resume") {
  if (readFileSync(store.marker,"utf8") !== name) throw Error("Unexpected maintenance marker");
  unlinkSync(store.marker);
} else throw Error("Expected health, telegram-check, backup, hold, resume or restore");
