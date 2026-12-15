import { DatabaseSync, backup } from "node:sqlite";
import { mkdirSync, readFileSync, readdirSync, existsSync, renameSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const scripts = fileURLToPath(new URL("../migrations/", import.meta.url));

function atomic(db, run) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = run();
    db.exec("COMMIT");
    return value;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

// Keep SQL, triggers and the migration ledger shared with the Worker.
export function migrate(db, directory = scripts) {
  const files = readdirSync(directory).filter(name => /^\d+_.*\.sql$/.test(name)).sort();
  if (!files.length) throw Error("No migrations found");
  atomic(db, () => {
    db.exec("CREATE TABLE IF NOT EXISTS d1_migrations(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
    const applied = db.prepare("SELECT name FROM d1_migrations ORDER BY name").all();
    if (applied.some(({name}, i) => name !== files[i])) throw Error("Incompatible migration history");
    for (const name of files.slice(applied.length)) {
      db.exec(readFileSync(join(directory, name), "utf8"));
      db.prepare("INSERT INTO d1_migrations(name) VALUES(?)").run(name);
    }
    if (files.length > applied.length) verify(db);
  });
}

function verify(db) {
  if (db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok" ||
      db.prepare("PRAGMA foreign_key_check").get() ||
      !db.prepare("SELECT id FROM settings WHERE id=1").get() ||
      !db.prepare("SELECT name FROM d1_migrations LIMIT 1").get()) throw Error("Database check failed");
}

export function database(db) {
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        bind(...args) {
          const values = args.map(v => v instanceof ArrayBuffer ? new Uint8Array(v) : v);
          const execute = () => ({meta: {changes: Number(stmt.run(...values).changes)}});
          return {
            first: async () => stmt.get(...values) ?? null,
            all: async () => ({results: stmt.all(...values)}),
            run: async () => execute(),
            execute,
          };
        },
      };
    },
    // Never yield the connection between statements (including changes()).
    batch: async statements => atomic(db, () => statements.map(s => s.execute())),
  };
}

export function storage(data = "/data", backups = "/backups") {
  mkdirSync(data, {recursive:true});
  mkdirSync(backups, {recursive:true});
  const file = join(data, "club.sqlite");
  const marker = join(data, "maintenance");
  function connect() {
    const db = new DatabaseSync(file);
    try {
      db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL");
      migrate(db);
      return db;
    } catch (err) { db.close(); throw err; }
  }

  async function snapshot(name, restore = false) {
    if (!/^[a-z0-9_-]+\.sqlite$/i.test(name)) throw Error("Invalid backup name");
    const path = join(backups, name);
    if (!restore && existsSync(path)) throw Error("Backup already exists");
    if (restore && ["-wal","-shm","-journal"].some(ext => existsSync(file + ext)))
      throw Error("SQLite journal present. Recover database before restoring.");
    const target = restore ? file : path;
    const tmp = target + "." + randomUUID() + ".partial";
    const source = new DatabaseSync(restore ? path : file, {readOnly: true});
    try {
      source.exec("PRAGMA busy_timeout=5000");
      await backup(source, tmp);
      const copy = new DatabaseSync(tmp, {readOnly:true});
      try { verify(copy); } finally { copy.close(); }
      renameSync(tmp, target);
    } finally {
      source.close();
      if (existsSync(tmp)) unlinkSync(tmp);
    }
  }

  async function daily(now = new Date()) {
    const name = "daily-" + now.toISOString().slice(0,10) + ".sqlite";
    if (!existsSync(join(backups, name))) await snapshot(name);
    const files = readdirSync(backups).filter(n => /^daily-\d{4}-\d{2}-\d{2}\.sqlite$/.test(n)).sort();
    for (const old of files.slice(0, -7)) unlinkSync(join(backups, old));
  }
  return {connect, snapshot, daily, marker};
}
