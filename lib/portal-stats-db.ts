import "server-only";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";

// Kho nhỏ cho số liệu cổng (lượt tra giá, đăng ký thông báo). Nằm cạnh kho hồ sơ lệch phí trên VPS,
// hoặc ở VTDD_PORTAL_STATS_DB nếu được cấu hình riêng.
let database: DatabaseSync | undefined;

export function portalStatsPath() {
  if (process.env.VTDD_PORTAL_STATS_DB) return process.env.VTDD_PORTAL_STATS_DB;
  const fee = process.env.VTDD_TRADEIN_FEE_DB;
  if (!fee) throw new Error("Chưa cấu hình nơi lưu số liệu.");
  return join(dirname(fee), "portal-stats.sqlite");
}

export function portalStatsDatabase() {
  if (database) return database;
  const db = new DatabaseSync(portalStatsPath());
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS tradein_hits(
      day TEXT NOT NULL, model_id TEXT NOT NULL, model TEXT NOT NULL, count INTEGER NOT NULL,
      PRIMARY KEY(day, model_id)
    );
    CREATE TABLE IF NOT EXISTS push_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS push_subscriptions(
      endpoint TEXT PRIMARY KEY, subscription TEXT NOT NULL, topics TEXT NOT NULL,
      pmh_actor TEXT, pmh_store TEXT, created TEXT NOT NULL, updated TEXT NOT NULL
    );
  `);
  database = db;
  return db;
}

/** Dùng cho kiểm thử: mở kho ở đường dẫn khác. */
export function resetPortalStatsDatabase() {
  database?.close();
  database = undefined;
}
