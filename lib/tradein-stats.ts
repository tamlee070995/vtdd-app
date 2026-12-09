import "server-only";
import { portalStatsDatabase } from "./portal-stats-db";

// Đếm lượt tra giá theo ngày (giờ Việt Nam) và theo máy. Không lưu IP hay thông tin người tra.
export const TRADEIN_STATS_RETENTION_DAYS = 400;

export function vietnamDay(at = new Date()) {
  return new Date(at.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}

// Chống bấm lặp và gởi dồn: chỉ giữ trong bộ nhớ, tự xóa sau vài phút, không ghi ra đĩa.
const recentKeys = new Map<string, number>();
const perClient = new Map<string, { count: number; reset: number }>();
const DEDUPE_MS = 10 * 60_000, WINDOW_MS = 60_000, PER_CLIENT_LIMIT = 30;

export function acceptTradeinHit(client: string, modelId: string, now = Date.now()) {
  if (recentKeys.size > 50_000 || perClient.size > 50_000) { recentKeys.clear(); perClient.clear(); }
  const bucket = perClient.get(client);
  if (bucket && bucket.reset > now) {
    if (bucket.count >= PER_CLIENT_LIMIT) return false;
    bucket.count++;
  } else perClient.set(client, { count: 1, reset: now + WINDOW_MS });
  const key = `${client}\u0000${modelId}`, last = recentKeys.get(key);
  if (last && now - last < DEDUPE_MS) return false;
  recentKeys.set(key, now);
  return true;
}

let lastCleanup = "";
export function recordTradeinHit(modelId: string, model: string, at = new Date()) {
  const db = portalStatsDatabase(), day = vietnamDay(at);
  db.prepare(`INSERT INTO tradein_hits(day, model_id, model, count) VALUES(?, ?, ?, 1)
    ON CONFLICT(day, model_id) DO UPDATE SET count = count + 1, model = excluded.model`).run(day, modelId, model);
  if (lastCleanup !== day) {
    lastCleanup = day;
    const oldest = vietnamDay(new Date(at.getTime() - TRADEIN_STATS_RETENTION_DAYS * 86_400_000));
    db.prepare("DELETE FROM tradein_hits WHERE day < ?").run(oldest);
  }
}

export type TradeinStats = { days: number; total: number; today: number; daily: { day: string; count: number }[]; top: { model: string; count: number }[] };

export function readTradeinStats(days = 30, at = new Date()): TradeinStats {
  const span = Math.min(Math.max(Math.trunc(days) || 30, 1), 365);
  const db = portalStatsDatabase(), today = vietnamDay(at);
  const from = vietnamDay(new Date(at.getTime() - (span - 1) * 86_400_000));
  const rows = db.prepare("SELECT day, SUM(count) AS count FROM tradein_hits WHERE day >= ? GROUP BY day").all(from) as { day: string; count: number }[];
  const byDay = new Map(rows.map(row => [row.day, Number(row.count)]));
  const daily = Array.from({ length: span }, (_, index) => {
    const day = vietnamDay(new Date(at.getTime() - (span - 1 - index) * 86_400_000));
    return { day, count: byDay.get(day) ?? 0 };
  });
  const top = (db.prepare(`SELECT model_id, MAX(model) AS model, SUM(count) AS count FROM tradein_hits WHERE day >= ?
    GROUP BY model_id ORDER BY count DESC, model LIMIT 10`).all(from) as { model: string; count: number }[])
    .map(row => ({ model: row.model, count: Number(row.count) }));
  return { days: span, total: daily.reduce((sum, item) => sum + item.count, 0), today: byDay.get(today) ?? 0, daily, top };
}
