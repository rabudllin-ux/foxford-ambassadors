import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
function setup() {
  const db = new DatabaseSync(":memory:");
  for (const file of [
    "0001_initial.sql",
    "0002_missions.sql",
    "0003_inventory_version.sql",
  ])
    db.exec(
      readFileSync(new URL("../migrations/" + file, import.meta.url), "utf8"),
    );
  return db;
}
test("legacy bonuses merge without loss and leave an auditable transfer", () => {
  const db = setup();
  db.exec(
    "INSERT INTO users(id,name,points,bonuses,free_spins) VALUES('u','User',120,50,2)",
  );
  db.exec(
    readFileSync(
      new URL("../migrations/0004_unified_balance.sql", import.meta.url),
      "utf8",
    ),
  );
  const user = db.prepare("SELECT * FROM users WHERE id='u'").get()!;
  assert.equal(user.points, 170);
  assert.equal(user.bonuses, 0);
  assert.equal(user.free_spins, 2);
  const ledger = db
    .prepare("SELECT currency,amount FROM ledger ORDER BY id")
    .all();
  assert.deepEqual(
    ledger.map((r) => [r.currency, r.amount]),
    [
      ["bonuses", -50],
      ["points", 50],
    ],
  );
  db.close();
});
test("paid spins debit the shared balance; free spins do not debit it", () => {
  const db = setup();
  db.exec(
    "INSERT INTO users(id,name,points,free_spins) VALUES('u','User',50,1)",
  );
  db.exec(
    readFileSync(
      new URL("../migrations/0004_unified_balance.sql", import.meta.url),
      "utf8",
    ),
  );
  db.exec(
    "UPDATE settings SET data=json_set(data,'$.wheel_enabled',json('true'))",
  );
  const insert = db.prepare(
    "INSERT INTO operations(id,kind,actor,target,ref,data) VALUES(?,'spin','u','u','wheel',?)",
  );
  insert.run(
    "paid",
    JSON.stringify({ points: 25, free: 0, cost: 50, version: 1 }),
  );
  assert.equal(
    db.prepare("SELECT points FROM users WHERE id='u'").get()!.points,
    25,
  );
  assert.throws(
    () =>
      insert.run(
        "poor",
        JSON.stringify({ points: 300, free: 0, cost: 50, version: 1 }),
      ),
    /SPIN_BALANCE/,
  );
  insert.run(
    "free",
    JSON.stringify({ points: 100, free: 1, cost: 50, version: 1 }),
  );
  const user = db.prepare("SELECT * FROM users WHERE id='u'").get()!;
  assert.equal(user.points, 125);
  assert.equal(user.free_spins, 0);
  db.close();
});
