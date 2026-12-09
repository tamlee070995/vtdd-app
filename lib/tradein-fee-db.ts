import { DatabaseSync } from "node:sqlite";

let database: DatabaseSync | undefined;

const importedBonusRules = [
  ["01c30c0c-4405-480a-953a-6b0690e67e0b","56542","2026-01-01","2026-12-31",0,4_999_999,50_000],
  ["24f934ba-8fde-4a6f-83f0-b3f8492d2abe","56542","2026-01-01","2026-12-31",5_000_000,9_999_999,80_000],
  ["3a144e8b-53fa-4d6f-82d7-b3df35851bdf","56542","2026-01-01","2026-12-31",10_000_000,100_000_000,120_000],
  ["875203ea-980c-4439-b370-b1dec1e661c1","25264","2026-08-17","2026-08-31",0,4_999_999,100_000],
  ["611b2ed0-282e-48b1-9e23-c0fcbb50395d","25264","2026-08-17","2026-08-31",5_000_000,9_999_999,160_000],
  ["b8a78fe1-e2dc-48e5-8215-98542c44fee0","25264","2026-08-17","2026-08-31",10_000_000,100_000_000,240_000],
  ["b38ed6ff-e1ac-42f6-bb23-10b44a502e26","25264","2026-09-01","2026-12-31",0,4_999_999,110_000],
  ["daabc6fa-6278-4add-a88f-8ce7609157ff","25264","2026-09-01","2026-12-31",5_000_000,9_999_999,200_000],
  ["6fa89e99-67c2-4305-ab1b-ddd9e5254bba","25264","2026-09-01","2026-12-31",10_000_000,100_000_000,300_000],
] as const;

export function repairFeeBonusImport(db:DatabaseSync) {
  return feeTransaction(db,()=>{
    const migration="bonus-vnd-import";
    if(db.prepare("SELECT 1 FROM fee_records WHERE kind='migration' AND id=?").get(migration))return 0;
    const at=new Date().toISOString();
    const corrected=db.prepare(`WITH expected(id,partner,valid_from,valid_to,low,high,bonus) AS (
      VALUES ${importedBonusRules.map(()=>"(?,?,?,?,?,?,?)").join(",")}
    ) UPDATE fee_records AS previous SET
      payload=json_set(previous.payload,'$.low',expected.low,'$.high',expected.high,'$.bonus',expected.bonus), updated=?
    FROM expected WHERE previous.kind='bonus' AND previous.id=expected.id AND json_extract(previous.payload,'$.partner')=expected.partner
      AND json_extract(previous.payload,'$.from')=expected.valid_from AND json_extract(previous.payload,'$.to')=expected.valid_to
      AND json_extract(previous.payload,'$.low')=0 AND json_extract(previous.payload,'$.high')=0
      AND json_extract(previous.payload,'$.bonus')=expected.bonus/1000`)
      .run(...importedBonusRules.flat(),at).changes;
    if(corrected){
      db.prepare("INSERT INTO fee_records VALUES('migration',?,?,?)").run(migration,String(corrected),at);
      db.prepare("INSERT INTO fee_audit(actor,action,target,detail,at) VALUES(?,?,?,?,?)")
        .run("Hệ thống","Sửa đơn vị tiền thưởng đã nhập","bonus",String(corrected),at);
    }
    return Number(corrected);
  });
}

export function tradeinFeeDatabase() {
  if (database) return database;
  const path = process.env.VTDD_TRADEIN_FEE_DB;
  if (!path) throw new Error("Thiếu kho hồ sơ.");
  database = new DatabaseSync(path);
  database.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS fee_sessions(
      token_hash TEXT PRIMARY KEY, account TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fee_session_activity(
      token_hash TEXT PRIMARY KEY REFERENCES fee_sessions(token_hash) ON DELETE CASCADE, seen INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fee_login_attempts(
      bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fee_cases(
      number INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE, owner TEXT NOT NULL, partner TEXT NOT NULL, imei TEXT NOT NULL,
      partner_visible INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, revision INTEGER NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT, payload TEXT NOT NULL
    );
    DROP INDEX IF EXISTS fee_one_submitted_per_imei;
    CREATE UNIQUE INDEX IF NOT EXISTS fee_one_active_per_imei ON fee_cases(imei) WHERE status NOT IN ('draft','deleted');
    CREATE INDEX IF NOT EXISTS fee_partner_scope ON fee_cases(partner,partner_visible,status);
    CREATE TABLE IF NOT EXISTS fee_attachments(
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES fee_cases(id), name TEXT NOT NULL,
      mime TEXT NOT NULL, size INTEGER NOT NULL, body BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fee_events(
      seq INTEGER PRIMARY KEY AUTOINCREMENT, case_id TEXT NOT NULL REFERENCES fee_cases(id), actor TEXT NOT NULL,
      at TEXT NOT NULL, label TEXT NOT NULL, from_status TEXT, to_status TEXT NOT NULL, note TEXT NOT NULL,
      partner_visible INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS fee_partner_event ON fee_events(case_id, at DESC, seq DESC) WHERE to_status='partner';
    CREATE TRIGGER IF NOT EXISTS fee_event_no_delete BEFORE DELETE ON fee_events BEGIN SELECT RAISE(ABORT,'Audit is append only'); END;
    CREATE TRIGGER IF NOT EXISTS fee_event_no_update BEFORE UPDATE ON fee_events BEGIN SELECT RAISE(ABORT,'Audit is append only'); END;
    CREATE TABLE IF NOT EXISTS fee_operations(
      account TEXT NOT NULL, operation TEXT NOT NULL, signature TEXT NOT NULL,
      case_id TEXT NOT NULL REFERENCES fee_cases(id), PRIMARY KEY(account,operation)
    );
    CREATE TABLE IF NOT EXISTS fee_gas_event_status(
      seq INTEGER PRIMARY KEY REFERENCES fee_events(seq), source_status TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fee_gas_snapshot(
      key TEXT PRIMARY KEY, value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fee_price_versions(
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, partner TEXT NOT NULL, program TEXT NOT NULL, grade_count INTEGER NOT NULL,
      valid_from TEXT NOT NULL, valid_to TEXT NOT NULL, state TEXT NOT NULL, previous_id TEXT,
      filename TEXT NOT NULL, uploader TEXT NOT NULL, uploaded_at TEXT NOT NULL, digest TEXT NOT NULL,
      rows INTEGER NOT NULL, warnings TEXT NOT NULL, payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS fee_price_scope ON fee_price_versions(state,kind,partner,program,valid_from,valid_to);
    CREATE TABLE IF NOT EXISTS fee_price_archive(
      id TEXT PRIMARY KEY REFERENCES fee_price_versions(id), payload TEXT NOT NULL, archived_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fee_price_rules(
      id TEXT PRIMARY KEY, data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fee_price_rule_archive(
      id TEXT PRIMARY KEY, data TEXT NOT NULL, archived_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fee_model_mappings(
      id TEXT PRIMARY KEY, data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fee_price_history(
      seq INTEGER PRIMARY KEY AUTOINCREMENT, item TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL, label TEXT NOT NULL, detail TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS fee_price_history_item ON fee_price_history(item,seq);
    CREATE TABLE IF NOT EXISTS fee_records(
      kind TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY(kind,id)
    );
    CREATE TABLE IF NOT EXISTS fee_audit(
      seq INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL,
      detail TEXT NOT NULL, at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fee_presupport(
      id TEXT PRIMARY KEY, partner TEXT NOT NULL, imei TEXT NOT NULL, payload TEXT NOT NULL, used_case TEXT,
      UNIQUE(partner,imei)
    );
  `);
  repairFeeBonusImport(database);
  return database;
}

export function tradeinFeeSnapshotInfo(db = tradeinFeeDatabase()) {
  const item = db.prepare("SELECT value FROM fee_gas_snapshot WHERE key='summary'").get();
  return item ? JSON.parse(String(item.value)) as { capturedAt: string; cases: number; active: number; periods: string[] } : null;
}

export function feeTransaction<T>(db: DatabaseSync, operation: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = operation();
    db.exec("COMMIT");
    return value;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
