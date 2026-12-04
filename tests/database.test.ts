import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
function migrate(db: DatabaseSync, filename: string) {
  db.exec(readFileSync(new URL("../migrations/" + filename, import.meta.url), "utf8"));
}
function database(version = 8) {
  const db = new DatabaseSync(":memory:");
  for (const name of ["0001_initial.sql", "0002_missions.sql", "0003_inventory_version.sql", "0004_unified_balance.sql"])
    migrate(db, name);
  if (version >= 5) {
    db.exec(`CREATE TABLE d1_migrations(name TEXT,applied_at TEXT);
      INSERT INTO d1_migrations VALUES ('0002_missions.sql','2019-01-01 00:00:00');`);
    migrate(db, "0005_mission_start.sql");
  }
  if (version >= 6) migrate(db, "0006_delayed_video_rewards.sql");
  if (version >= 7) migrate(db, "0007_confirm_exchange_price.sql");
  if (version >= 8) migrate(db, "0008_security_atomic_updates.sql");
  db.exec(
    "INSERT INTO users(id,name) VALUES('admin','Owner'),('one','One'),('two','Two');",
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
  time = new Date().toISOString(),
) {
  return db
    .prepare(
      "INSERT INTO operations(id,kind,actor,target,ref,data,created_at) VALUES(?,?,?,?,?,?,?)",
    )
    .run(id, kind, "admin", target, ref, JSON.stringify(data), time);
}
function submission(
  db: DatabaseSync,
  id: string,
  user = "one",
  week = "2026-11-23",
) {
  db.prepare(
    "INSERT INTO submissions(id,user_id,mission_id,mission_title,mission_version,base,bonus1,bonus2,bonus3,video_key,url,published_at,week,due_at,created_at) VALUES(?,?,'trend','Original title',1,50,50,75,100,?,'https://www.tiktok.com/@x/video/1','2020-01-01T00:00:00Z',?,'2020-01-15T00:00:00Z','2020-01-07T10:12:40.123Z')",
  ).run(id, user, id, week);
}
const one = (db: DatabaseSync, sql: string) =>
  db.prepare(sql).get() as Record<string, any>;
test("mission starts and legacy duplicate links are enforced for new submissions", () => {
  const db = database(4);
  submission(db, "legacy");
  db.exec(`UPDATE submissions SET video_key='tiktok:00123' WHERE id='legacy';
    CREATE TABLE d1_migrations(name TEXT, applied_at TEXT);
    INSERT INTO d1_migrations VALUES('0002_missions.sql','2026-11-27 12:00:00');`);
  db.exec(readFileSync(new URL("../migrations/0005_mission_start.sql", import.meta.url), "utf8"));
  assert.equal(one(db, "SELECT status FROM submissions WHERE id='legacy'").status, "pending");
  assert.equal(one(db, "SELECT started_at FROM missions WHERE id='trend'").started_at, "2026-11-27T12:00:00.000Z");
  const submit = db.prepare(`INSERT INTO submissions(id,user_id,mission_id,mission_title,mission_version,base,bonus1,bonus2,bonus3,video_key,url,published_at,week,due_at)
    VALUES('new','one','trend','Trend',1,50,50,75,100,?,'url',?,'2026-11-23','2026-12-10T00:00:00Z')`);
  assert.throws(() => submit.run("tiktok:99","2026-11-27T11:59:59Z"), /BEFORE_MISSION_START/);
  assert.throws(() => submit.run("tiktok:123","2026-11-28T00:00:00Z"), /video_key/);
  submit.run("tiktok:99","2026-11-27T12:00:00Z");
  db.exec("UPDATE missions SET active=0 WHERE id='trend'");
  assert.throws(() => submit.run("tiktok:88","2026-11-28T00:00:00Z"), /MISSION_CHANGED/);

  db.exec("INSERT INTO missions(id,title,description,difficulty,base,bonus1,bonus2,bonus3,active) VALUES('draft','x','x','simple',0,0,0,0,0)");
  assert.equal(one(db, "SELECT started_at FROM missions WHERE id='draft'").started_at, null);
  db.exec("UPDATE missions SET active=1 WHERE id='draft'");
  const start = one(db, "SELECT started_at FROM missions WHERE id='draft'").started_at;
  assert.ok(Number.isFinite(Date.parse(start)));
  db.exec("UPDATE missions SET active=0 WHERE id='draft'; UPDATE missions SET active=1 WHERE id='draft'");
  assert.equal(one(db, "SELECT started_at FROM missions WHERE id='draft'").started_at, start);
});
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
  assert.equal(one(db, "SELECT points FROM users WHERE id='one'").points, 0);
  assert.throws(
    () => op(db, "a2", "approve", "one", "s1", { free_spins: 1 }),
    /ALREADY_REVIEWED/,
  );
  const snapshot = {
    views: 2000,
    evidence: "snapshot",
    sampled_at: "2020-01-15T00:00:00Z",
  };
  assert.throws(() => op(db,"early","views","one","s1",snapshot,"2020-01-21T10:12:40.122Z"), /VIEWS_NOT_DUE/);
  assert.throws(() => op(db,"late-sample","views","one","s1",{...snapshot,sampled_at:"2020-01-16T12:00:00Z"}), /VIEWS_EVIDENCE_WINDOW/);
  assert.equal(one(db, "SELECT count(*) AS n FROM ledger").n, 0);
  op(db, "v1", "views", "one", "s1", snapshot, "2020-01-21T10:12:40.123Z");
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
test("switching payout timing preserves prior base, view, referral and spin awards", () => {
  const db = database(5);
  db.exec("UPDATE users SET inviter='two' WHERE id='one'");
  for (const id of ["partial", "finished", "pending"]) submission(db, id);
  const rewards = { free_spins: 2, referral_bonus: 50, referral_enabled: 1 };
  const evidence = { views: 2000, evidence: "snapshot", sampled_at: "2020-01-15T00:00:00Z" };
  op(db, "a1", "approve", "one", "partial", rewards);
  op(db, "a2", "approve", "one", "finished", rewards);
  op(db, "v2", "views", "one", "finished", evidence);
  migrate(db, "0006_delayed_video_rewards.sql");
  assert.equal(one(db, "SELECT sum(base_paid) AS paid FROM submissions").paid, 2);
  assert.equal(one(db, "SELECT points FROM users WHERE id='one'").points, 175);
  assert.throws(() => op(db, "duplicate", "views", "one", "finished", evidence), /VIEWS_NOT_DUE_OR_SETTLED/);
  op(db, "v1", "views", "one", "partial", evidence);
  assert.match(one(db, "SELECT text FROM notifications ORDER BY id DESC LIMIT 1").text, /Начислено баллов: 75/);
  op(db, "a3", "approve", "one", "pending", rewards);
  assert.equal(one(db, "SELECT points FROM users WHERE id='one'").points, 250);
  op(db, "v3", "views", "one", "pending", evidence);
  assert.equal(one(db, "SELECT points FROM users WHERE id='one'").points, 375);
  assert.equal(one(db, "SELECT free_spins FROM users WHERE id='one'").free_spins, 6);
  assert.equal(one(db, "SELECT points FROM users WHERE id='two'").points, 50);
  db.close();
});
test("changed gift price cannot charge more than confirmed", () => {
  const db = database();
  db.exec("UPDATE users SET points=3000,accepted=10,views=10000; UPDATE products SET stock=1 WHERE id='airpods'");
  assert.throws(() => op(db,"stale","redeem","one","airpods",{expected_price:2000}), /PRICE_CHANGED/);
  assert.equal(one(db,"SELECT points FROM users WHERE id='one'").points,3000);
  assert.equal(one(db,"SELECT stock FROM products WHERE id='airpods'").stock,1);
  op(db,"confirmed","redeem","one","airpods",{expected_price:2500});
  assert.equal(one(db,"SELECT points FROM users WHERE id='one'").points,500);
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
  assert.equal(one(db, "SELECT points FROM users WHERE id='two'").points, 0);
  assert.equal(one(db, "SELECT free_spins FROM users WHERE id='one'").free_spins, 0);
  const evidence = { views: 0, evidence: "snapshot", sampled_at: "2020-01-15T00:00:00Z" };
  op(db, "v2", "views", "one", "s2", evidence);
  assert.equal(one(db, "SELECT points FROM users WHERE id='two'").points, 0);
  assert.match(one(db,"SELECT text FROM notifications ORDER BY id DESC LIMIT 1").text, /на проверке: 1/);
  op(db, "v1", "views", "one", "s1", evidence);
  assert.match(one(db,"SELECT text FROM notifications ORDER BY id DESC LIMIT 1").text, /на проверке: 0/);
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
