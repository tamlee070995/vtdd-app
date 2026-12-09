const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const load = require('../scripts/pmh-runtime-loader.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vtdd-stats-'));
process.env.VTDD_PORTAL_STATS_DB = path.join(dir, 'stats.sqlite');
const stats = load('lib/tradein-stats.ts');
const db = load('lib/portal-stats-db.ts');

test('hits are counted per Vietnam day and model, with top models and zero-filled days', () => {
  const at = new Date('2026-12-09T20:00:00Z'); // 03:00 ngày 10/12 giờ Việt Nam
  assert.equal(stats.vietnamDay(at), '2026-12-10');
  stats.recordTradeinHit('apple|iphone 11|64gb', 'iPhone 11 · 64GB', at);
  stats.recordTradeinHit('apple|iphone 11|64gb', 'iPhone 11 · 64GB', at);
  stats.recordTradeinHit('samsung|a52|128gb', 'Galaxy A52 · 128GB', new Date('2026-12-08T03:00:00Z'));
  const result = stats.readTradeinStats(7, at);
  assert.equal(result.daily.length, 7);
  assert.equal(result.today, 2);
  assert.equal(result.total, 3);
  assert.deepEqual(result.top, [{ model: 'iPhone 11 · 64GB', count: 2 }, { model: 'Galaxy A52 · 128GB', count: 1 }]);
  assert.equal(result.daily.at(-1).day, '2026-12-10');
  assert.equal(result.daily.find(item => item.day === '2026-12-09').count, 0);
});
test('rows older than the retention window are removed on the first hit of a new day', () => {
  const database = db.portalStatsDatabase();
  database.prepare("INSERT INTO tradein_hits VALUES('2024-01-01','x','Old',5)").run();
  stats.recordTradeinHit('y', 'New', new Date('2026-12-11T03:00:00Z'));
  assert.equal(database.prepare("SELECT COUNT(*) AS n FROM tradein_hits WHERE day='2024-01-01'").get().n, 0);
});
test('the in-memory guard drops repeats of the same model and bursts from one client', () => {
  const now = 1_000_000;
  assert.equal(stats.acceptTradeinHit('1.1.1.1', 'm1', now), true);
  assert.equal(stats.acceptTradeinHit('1.1.1.1', 'm1', now + 1000), false);
  assert.equal(stats.acceptTradeinHit('2.2.2.2', 'm1', now + 1000), true);
  assert.equal(stats.acceptTradeinHit('1.1.1.1', 'm1', now + 11 * 60_000), true);
  let accepted = 0;
  for (let index = 0; index < 50; index++) if (stats.acceptTradeinHit('3.3.3.3', `burst-${index}`, now)) accepted++;
  assert.equal(accepted, 30);
});
test.after(() => { db.resetPortalStatsDatabase(); fs.rmSync(dir, { recursive: true, force: true }); });
