import test from "node:test";
import assert from "node:assert/strict";
import { readConfig } from "../scripts/read-config.mjs";

test("bot setup reads the actual JSONC configuration including trailing commas", () => {
  const config = readConfig(new URL("../wrangler.jsonc", import.meta.url));
  assert.equal(config.d1_databases[0].binding, "DB");
  assert.equal(config.assets.binding, "ASSETS");
  assert.ok(config.vars.OWNER_TELEGRAM_ID);
});
