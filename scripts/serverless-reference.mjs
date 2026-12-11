import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const migrations = new URL("../migrations/", import.meta.url);
const output = new URL("../migration/telegram-serverless/reference/", import.meta.url);
const db = new DatabaseSync(":memory:");
const quote = value => value === null ? "NULL" : typeof value === "number" ? String(value) : `'${String(value).replaceAll("'", "''")}'`;
const ident = name => `"${name.replaceAll('"', '""')}"`;
const json = value => JSON.stringify(value, null, 2) + "\n";
try {
  const contract = JSON.parse(readFileSync(new URL("../migration/telegram-serverless/api-contract.json", import.meta.url), "utf8"));
  const server = readFileSync(new URL("../src/server/index.ts", import.meta.url), "utf8");
  const routes = [...server.matchAll(/method === "(GET|POST)" && path === "([^"]+)"/g)].map(m => `${m[1]} ${m[2]}`).sort();
  if (server.includes('path.startsWith("/api/attachments/")')) routes.push("GET /api/attachments/:id");
  if (server.includes('path.startsWith("/api/catalog-images/")')) routes.push("GET /api/catalog-images/:id");
  routes.sort();
  assert.deepEqual(contract.routes.map(r => `${r.method} ${r.path}`).sort(), routes, "Update the route contract after API changes");
  const endpoints = contract.routes.map(r => r.endpoint).filter(Boolean);
  assert.equal(new Set(endpoints).size, endpoints.length, "Duplicate endpoint name");
  db.exec("CREATE TABLE d1_migrations(name TEXT,applied_at TEXT)");
  const hashes = [];
  for (const name of readdirSync(migrations).filter(n => n.endsWith(".sql")).sort()) {
    const sql = readFileSync(new URL(name, migrations), "utf8").replaceAll("\r\n", "\n");
    db.exec(sql);
    // Stable reference date, not the launch date of the department's program.
    db.prepare("INSERT INTO d1_migrations VALUES(?, '2026-11-27 00:00:00')").run(name);
    hashes.push({ name, sha256: createHash("sha256").update(sql).digest("hex") });
  }
  const objects = db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name!='d1_migrations' ORDER BY rowid").all();
  const tables = objects.filter(o => o.type === "table");
  const schema = "-- SQLite reference only. Review Telegram compatibility before applying.\nPRAGMA foreign_keys=ON;\n" + objects.filter(o => o.type !== "trigger").map(o => o.sql + ";\n").join("\n");
  const triggers = "-- Install only after reference seed/history import. Requires runtime compatibility tests.\n" + objects.filter(o => o.type === "trigger").map(o => o.sql + ";\n").join("\n");
  const seed = Object.fromEntries(tables.map(t => [t.name, db.prepare(`SELECT * FROM ${ident(t.name)} ORDER BY rowid`).all()]));
  const seedSql = "-- Clean repository defaults, not live settings or participant data.\n" + Object.entries(seed).flatMap(([name, rows]) => rows.map(row => `INSERT INTO ${ident(name)} (${Object.keys(row).map(ident).join(",")}) VALUES (${Object.values(row).map(quote).join(",")});`)).join("\n") + "\n";
  const restore = new DatabaseSync(":memory:");
  try {
    restore.exec(schema); restore.exec(seedSql); restore.exec(triggers);
    assert.equal(restore.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.equal(restore.prepare("PRAGMA foreign_key_check").all().length, 0);
    for (const table of tables) {
      assert.deepEqual(restore.prepare(`SELECT * FROM ${ident(table.name)} ORDER BY rowid`).all(), seed[table.name]);
    }
    for (const name of ["users", "submissions", "orders", "operations", "ledger", "referrals", "notifications", "reset_events", "parent_wallets", "attachments", "catalog_images"])
      assert.equal(seed[name].length, 0, `Unexpected personal or operational data: ${name}`);
  } finally { restore.close(); }
  const files = {
    "schema.sql": schema,
    "triggers.sql": triggers,
    "seed.sql": seedSql,
    "seed.json": json(seed),
    "inventory.json": json({
      status: "reference_not_telegram_adapter",
      migration_hashes_normalized_lf: hashes,
      seed_mission_start_reference: "2026-11-27T00:00:00.000Z",
      tables: tables.map(t => ({ name: t.name, columns: db.prepare(`PRAGMA table_info(${ident(t.name)})`).all(), seed_rows: seed[t.name].length })),
      triggers: objects.filter(o => o.type === "trigger").map(o => o.name),
    }),
  };
  const check = process.argv.includes("--check");
  if (!check) mkdirSync(output, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    if (check) assert.equal(readFileSync(new URL(name, output), "utf8").replaceAll("\r\n", "\n"), content, `Regenerate reference: ${name}`);
    else writeFileSync(new URL(name, output), content);
  }
  console.log(`${check ? "Checked" : "Generated"} reference: ${tables.length} tables, ${objects.filter(o => o.type === "trigger").length} triggers; SQLite restore and empty participant data verified.`);
} finally { db.close(); }
