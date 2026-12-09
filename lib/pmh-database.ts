import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export function openPmhDatabase(filename: string) {
  if (filename !== ":memory:") mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS pmh_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    INSERT OR IGNORE INTO pmh_settings(key,value) VALUES('database_id',lower(hex(randomblob(16))));
    CREATE TABLE IF NOT EXISTS pmh_codes(
      pin TEXT PRIMARY KEY,denomination TEXT NOT NULL,suffix TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN('available','used','held')),
      request_id TEXT,source_row INTEGER,historical INTEGER NOT NULL DEFAULT 0,notes TEXT NOT NULL DEFAULT '[]');
    CREATE INDEX IF NOT EXISTS pmh_available ON pmh_codes(suffix,denomination,state);
    CREATE TABLE IF NOT EXISTS pmh_requests(
      id TEXT PRIMARY KEY,actor TEXT NOT NULL,store TEXT NOT NULL,imei TEXT NOT NULL,new_imei TEXT NOT NULL,
      flow TEXT NOT NULL CHECK(flow IN('NgoaiDS','ChienGia')),is_event INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN('Pending','Approved','Rejected_Soft','Rejected_Hard','Cancelled')),
      body TEXT NOT NULL,pin TEXT NOT NULL DEFAULT '',denomination TEXT NOT NULL DEFAULT '',reason TEXT NOT NULL DEFAULT '',
      reject_slots TEXT NOT NULL DEFAULT '[]',deadline INTEGER NOT NULL DEFAULT 0,
      claimed_by TEXT NOT NULL DEFAULT '',claim_until INTEGER NOT NULL DEFAULT 0,completed INTEGER NOT NULL DEFAULT 0,
      source_row INTEGER UNIQUE,notes TEXT NOT NULL DEFAULT '[]');
    CREATE INDEX IF NOT EXISTS pmh_actor ON pmh_requests(actor,created_at DESC);
    CREATE INDEX IF NOT EXISTS pmh_identity ON pmh_requests(imei,status);
    CREATE TABLE IF NOT EXISTS pmh_events(
      seq INTEGER PRIMARY KEY AUTOINCREMENT,request_id TEXT NOT NULL,actor TEXT NOT NULL,
      event TEXT NOT NULL,created_at TEXT NOT NULL,detail TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS pmh_events_request_event ON pmh_events(request_id,event,seq);
    CREATE TRIGGER IF NOT EXISTS pmh_events_no_delete BEFORE DELETE ON pmh_events BEGIN SELECT RAISE(ABORT,'Audit is append only'); END;
    CREATE TRIGGER IF NOT EXISTS pmh_events_no_update BEFORE UPDATE ON pmh_events BEGIN SELECT RAISE(ABORT,'Audit is append only'); END;
    CREATE TABLE IF NOT EXISTS pmh_operations(actor TEXT NOT NULL,id TEXT NOT NULL,digest TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(actor,id));
    CREATE TABLE IF NOT EXISTS pmh_jobs(request_id TEXT PRIMARY KEY,attempt INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL,lease_until INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS pmh_outbox(id TEXT PRIMARY KEY,request_id TEXT NOT NULL,content TEXT NOT NULL,attempt INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL,sent INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS pmh_blocks(kind TEXT NOT NULL CHECK(kind IN('user','store')),identifier TEXT NOT NULL,note TEXT NOT NULL,by_actor TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(kind,identifier));
    CREATE TABLE IF NOT EXISTS pmh_replication(seq INTEGER PRIMARY KEY,payload TEXT NOT NULL,remote_value TEXT,synced INTEGER NOT NULL DEFAULT 0);
  `);
  const cycleTables = ["pmh_codes", "pmh_requests"];
  const hasCycle = (table: string) => db.prepare(`PRAGMA table_info(${table})`).all().some(column => column.name === "cycle");
  if (cycleTables.some(table => !hasCycle(table))) pmhTransaction(db, () => {
    for (const table of cycleTables) if (!hasCycle(table)) db.exec(`ALTER TABLE ${table} ADD COLUMN cycle TEXT NOT NULL DEFAULT ''`);
  });
  db.exec("CREATE INDEX IF NOT EXISTS pmh_cycle_stock ON pmh_codes(cycle,suffix,state,denomination); CREATE INDEX IF NOT EXISTS pmh_cycle_requests ON pmh_requests(cycle); CREATE INDEX IF NOT EXISTS pmh_issued_pin ON pmh_requests(pin) WHERE pin<>'';");
  // Keep an older app release from issuing out of a monthly book after a rollback.
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS pmh_check_cycle_before_submit BEFORE INSERT ON pmh_requests
    WHEN NEW.status='Pending' AND EXISTS(SELECT 1 FROM pmh_settings WHERE key='active' AND value='true')
      AND NEW.cycle<>coalesce((SELECT value FROM pmh_settings WHERE key='monthly_current'),'')
    BEGIN SELECT RAISE(ABORT,'PMH_CYCLE_MISMATCH'); END;
    CREATE TRIGGER IF NOT EXISTS pmh_check_cycle_before_allocate BEFORE UPDATE OF state ON pmh_codes
    WHEN NEW.state='used' AND OLD.state<>'used' AND (
      OLD.cycle<>coalesce((SELECT value FROM pmh_settings WHERE key='monthly_current'),'')
      OR NOT EXISTS(SELECT 1 FROM pmh_requests WHERE id=NEW.request_id AND cycle=OLD.cycle))
    BEGIN SELECT RAISE(ABORT,'PMH_CYCLE_MISMATCH'); END;
  `);
  return db;
}
let instance: DatabaseSync | undefined;
export function pmhDatabase() {
  if (!instance) {
    const filename = process.env.PMH_DATABASE_PATH;
    // Production must never silently create a fresh pool inside a release directory.
    if (!filename && process.env.NODE_ENV === "production") throw new Error("PMH_DATABASE_NOT_CONFIGURED");
    instance = openPmhDatabase(filename || resolve(".codex-run/pmh-dev/pmh.sqlite"));
  }
  return instance;
}
export function pmhTransaction<T>(db: DatabaseSync, operation: () => T) {
  db.exec("BEGIN IMMEDIATE");
  try { const result = operation(); db.exec("COMMIT"); return result; }
  catch (error) { db.exec("ROLLBACK"); throw error; }
}
