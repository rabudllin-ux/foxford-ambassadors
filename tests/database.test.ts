import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
function database(unified = true) {
  const db = new DatabaseSync(":memory:");
  db.exec(
    readFileSync(
      new URL("../migrations/0001_initial.sql", import.meta.url),
      "utf8",
    ),
  );
  db.exec(
    readFileSync(
      new URL("../migrations/0002_missions.sql", import.meta.url),
      "utf8",
    ),
  );
  db.exec(
    readFileSync(
      new URL("../migrations/0003_inventory_version.sql", import.meta.url),
      "utf8",
    ),
  );
  db.exec(
    "INSERT INTO users(id,name) VALUES('admin','Owner'),('one','One'),('two','Two');",
  );
  if (unified)
    db.exec(
      readFileSync(
        new URL("../migrations/0004_unified_balance.sql", import.meta.url),
        "utf8",
      ),
    );
  return db;
}
function op(
  db: DatabaseSync,
  id: string,
  kind: string,
  target: string,
  ref: string,
  data = {},
) {
  return db
    .prepare(
      "INSERT INTO operations(id,kind,actor,target,ref,data) VALUES(?,?,?,?,?,?)",
    )
    .run(id, kind, "admin", target, ref, JSON.stringify(data));
}
function submission(
  db: DatabaseSync,
  id: string,
  user = "one",
  week = "2026-11-23",
) {
  db.prepare(
    "INSERT INTO submissions(id,user_id,mission_id,mission_title,mission_version,base,bonus1,bonus2,bonus3,video_key,url,published_at,week,due_at) VALUES(?,?,'trend','Original title',1,50,50,75,100,?,'https://www.tiktok.com/@x/video/1','2020-01-01T00:00:00Z',?,'2020-01-15T00:00:00Z')",
  ).run(id, user, id, week);
}
const one = (db: DatabaseSync, sql: string) =>
  db.prepare(sql).get() as Record<string, any>;
test("fourth submission fails atomically; duplicated video cannot earn twice", () => {
  const db = database();
  for (let i = 0; i < 3; i++) submission(db, "s" + i);
  assert.throws(() => submission(db, "s3"), /WEEKLY_LIMIT/);
  assert.throws(() => submission(db, "s0", "two"), /UNIQUE/);
  assert.equal(one(db, "SELECT count(*) AS n FROM submissions").n, 3);
  db.close();
});
test("approval and view bonus are once only, reward snapshot survives mission edit", () => {
  const db = database();
  submission(db, "s1");
  db.exec("UPDATE missions SET base=900 WHERE id='trend'");
  op(db, "a1", "approve", "one", "s1", {
    free_spins: 1,
    referral_enabled: 0,
    referral_bonus: 50,
  });
  assert.equal(one(db, "SELECT points FROM users WHERE id='one'").points, 50);
  assert.throws(
    () => op(db, "a2", "approve", "one", "s1", { free_spins: 1 }),
    /ALREADY_REVIEWED/,
  );
  op(db, "v1", "views", "one", "s1", {
    views: 2000,
    evidence: "snapshot",
    sampled_at: "2020-01-15T00:00:00Z",
  });
  assert.equal(one(db, "SELECT points FROM users WHERE id='one'").points, 125);
  assert.throws(
    () => op(db, "v2", "views", "one", "s1", { views: 5000 }),
    /VIEWS_NOT_DUE_OR_SETTLED/,
  );
  assert.equal(
    one(db, "SELECT free_spins FROM users WHERE id='one'").free_spins,
    1,
  );
  db.close();
});
test("last prize can only be redeemed once; rejected redemption leaves balance intact", () => {
  const db = database();
  db.exec(
    "UPDATE users SET points=3000,accepted=10,views=10000; UPDATE products SET stock=1 WHERE id='airpods'",
  );
  op(db, "r1", "redeem", "one", "airpods");
  assert.throws(
    () => op(db, "r2", "redeem", "two", "airpods"),
    /REDEEM_UNAVAILABLE/,
  );
  assert.equal(one(db, "SELECT points FROM users WHERE id='two'").points, 3000);
  assert.equal(one(db, "SELECT points FROM users WHERE id='one'").points, 500);
  assert.equal(one(db, "SELECT count(*) AS n FROM orders").n, 1);
  assert.equal(
    one(db, "SELECT count(*) AS n FROM operations WHERE id='r2'").n,
    0,
  );
  op(db, "c1", "cancel_order", "one", "r1");
  assert.equal(
    one(db, "SELECT stock FROM products WHERE id='airpods'").stock,
    1,
  );
  assert.equal(one(db, "SELECT points FROM users WHERE id='one'").points, 3000);
  assert.throws(
    () => op(db, "c2", "cancel_order", "one", "r1"),
    /ORDER_CLOSED/,
  );
  db.close();
});
test("certificate requires accepted videos even with enough points", () => {
  const db = database();
  db.exec(
    "UPDATE products SET stock=1 WHERE id='ozon'; UPDATE users SET points=500 WHERE id='one'",
  );
  assert.throws(
    () => op(db, "r1", "redeem", "one", "ozon"),
    /REDEEM_UNAVAILABLE/,
  );
  assert.equal(one(db, "SELECT points FROM users WHERE id='one'").points, 500);
  db.close();
});
test("a redemption invalidates a stale stock edit so it cannot resurrect the prize", () => {
  const db = database();
  db.exec(
    "UPDATE users SET points=500,accepted=3 WHERE id='one'; UPDATE products SET stock=1 WHERE id='ozon'",
  );
  const original = one(
    db,
    "SELECT version FROM products WHERE id='ozon'",
  ).version;
  op(db, "order", "redeem", "one", "ozon");
  assert.equal(
    db
      .prepare("UPDATE products SET stock=1 WHERE id='ozon' AND version=?")
      .run(original).changes,
    0,
  );
  assert.equal(one(db, "SELECT stock FROM products WHERE id='ozon'").stock, 0);
  db.close();
});
test("top status requires both thresholds and survives reset; reset and restock only once", () => {
  const db = database();
  db.exec(
    "UPDATE users SET accepted=10,views=9999,points=750,free_spins=2 WHERE id='one'",
  );
  assert.equal(one(db, "SELECT top_at FROM users WHERE id='one'").top_at, null);
  db.exec("UPDATE users SET views=10000 WHERE id='one'");
  assert.ok(one(db, "SELECT top_at FROM users WHERE id='one'").top_at);
  db.exec(
    `INSERT INTO reset_events(id,due_at,announced_at,restock) VALUES('reset1','2020-01-10T00:00:00Z','2020-01-01T00:00:00Z','{"airpods":2}')`,
  );
  op(db, "resetop", "reset", "admin", "reset1");
  const u = one(db, "SELECT * FROM users WHERE id='one'");
  assert.equal(u.points, 0);
  assert.equal(u.views, 10000);
  assert.equal(u.accepted, 10);
  assert.equal(u.bonuses, 0);
  assert.equal(u.free_spins, 2);
  assert.ok(u.top_at);
  assert.throws(
    () => op(db, "resetop2", "reset", "admin", "reset1"),
    /RESET_NOT_DUE/,
  );
  assert.equal(
    one(db, "SELECT stock FROM products WHERE id='airpods'").stock,
    2,
  );
  db.close();
});
test("referrals, paid spins and wins use the same points balance", () => {
  const db = database();
  db.exec(
    "UPDATE users SET inviter='two' WHERE id='one'; UPDATE settings SET data=json_set(data,'$.wheel_enabled',json('true'))",
  );
  submission(db, "s1");
  submission(db, "s2");
  op(db, "a1", "approve", "one", "s1", {
    free_spins: 1,
    referral_enabled: 1,
    referral_bonus: 50,
  });
  op(db, "a2", "approve", "one", "s2", {
    free_spins: 1,
    referral_enabled: 1,
    referral_bonus: 50,
  });
  assert.equal(one(db, "SELECT points FROM users WHERE id='two'").points, 50);
  op(db, "spin1", "spin", "two", "wheel", {
    points: 300,
    free: 0,
    cost: 50,
    version: 1,
  });
  assert.equal(one(db, "SELECT bonuses FROM users WHERE id='two'").bonuses, 0);
  assert.equal(one(db, "SELECT points FROM users WHERE id='two'").points, 300);
  assert.throws(
    () =>
      op(db, "spin2", "spin", "two", "wheel", {
        points: 300,
        free: 0,
        cost: 350,
        version: 1,
      }),
    /SPIN_BALANCE/,
  );
  assert.throws(
    () =>
      op(db, "spin3", "spin", "one", "wheel", {
        points: 50,
        free: 1,
        cost: 50,
        version: 2,
      }),
    /WHEEL_CHANGED/,
  );
  assert.equal(
    one(db, "SELECT free_spins FROM users WHERE id='one'").free_spins,
    2,
  );
  db.close();
});
