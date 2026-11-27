// Local-only Telegram SDK fixture, signed with the fake token passed to wrangler dev.
import { createHmac } from "node:crypto";
const params = new URLSearchParams({
  auth_date: String(Math.floor(Date.now() / 1000)),
  user: JSON.stringify({ id: 7514879614, first_name: "Local QA" }),
});
const check = [...params]
  .sort(([a], [b]) => a.localeCompare(b, "en"))
  .map(([k, v]) => `${k}=${v}`)
  .join("\n");
params.set(
  "hash",
  createHmac(
    "sha256",
    createHmac("sha256", "WebAppData").update("TEST_ONLY_TOKEN").digest(),
  )
    .update(check)
    .digest("hex"),
);
console.log(
  "http://127.0.0.1:8787/admin#" +
    new URLSearchParams({
      tgWebAppData: params.toString(),
      tgWebAppVersion: "8.0",
      tgWebAppPlatform: "tdesktop",
    }).toString(),
);
