const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { gunzipSync } = require("node:zlib");
const { test } = require("node:test");
const load = require("../scripts/pmh-runtime-loader.cjs");
const { retire } = require("../deploy/vps/fee-price-retirement.cjs");
const { feePriceExpired } = load("lib/tradein-fee-price-types.ts");
const { activeFeePricing, archiveExpiredFeePrices, feeRuleKey, saveFeePriceDraft, saveFeeRule } = load("lib/tradein-fee-price-store.ts");
process.env.VTDD_TRADEIN_FEE_DB = ":memory:";
const { tradeinFeeDatabase } = load("lib/tradein-fee-db.ts");

test("retention follows three calendar months and uses the date in Viet Nam", () => {
  assert.equal(feePriceExpired("2026-01-31", new Date("2026-04-30T16:59:59Z")), false);
  assert.equal(feePriceExpired("2026-01-31", new Date("2026-04-30T17:00:00Z")), true);
  assert.equal(feePriceExpired("2026-11-30", new Date("2027-02-28T16:59:59Z")), false);
  assert.equal(feePriceExpired("2026-11-30", new Date("2027-02-28T17:00:00Z")), true);
});

test("prices and program subsidies leave the active stores with a recoverable copy", t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "vtdd-retention-"));
  const source = path.join(directory, "source.json");
  const folder = path.join(directory, "price-retention");
  t.after(() => {
    if (fs.existsSync(folder)) {
      for (const entry of fs.readdirSync(folder)) fs.unlinkSync(path.join(folder, entry));
      fs.rmdirSync(folder);
    }
    fs.unlinkSync(source);
    fs.rmdirSync(directory);
  });
  const old = { to: "2026-01-31", models: { "Máy thử": { grades: { "5": { base: 260000, mwg: 0 } } } } };
  const fresh = { ...old, to: "2026-04-30" };
  const retail = { sku: "00012", to: old.to, amount: 500000 };
  const oldRule = { program:"123", partner:"01", from:"2026-01-01", to:old.to, rule:{percent:50,min:1000,max:5000} };
  const newRule = { ...oldRule, program:"456", to:fresh.to };
  const current = { transactions: [{ id: "fixture" }], prices: [old, fresh], listPrices: [retail], rules:[oldRule,newRule] };
  const now = new Date("2026-04-30T17:00:00Z");
  fs.writeFileSync(source, JSON.stringify(current));
  assert.deepEqual(retire(source, false, now), { modelBooks: 1, listRows: 1, rules: 1 });
  assert.deepEqual(JSON.parse(fs.readFileSync(source)), current);
  assert.deepEqual(retire(source, true, now), { modelBooks: 1, listRows: 1, rules: 1 });
  assert.deepEqual(JSON.parse(fs.readFileSync(source)), { ...current, prices: [{ ...old, models: {} }, fresh], listPrices: [], rules:[newRule] });
  assert.deepEqual(retire(source, true, now), { modelBooks: 0, listRows: 0, rules: 0 });
  const backup = JSON.parse(gunzipSync(fs.readFileSync(path.join(folder, fs.readdirSync(folder)[0]))));
  assert.deepEqual(backup.models, [{ index: 0, book: old }]);
  assert.deepEqual(backup.list, [retail]);
  assert.deepEqual(backup.rules, [oldRule]);

  const db = tradeinFeeDatabase();
  const scope = { kind:"model", partner:"01", program:"", from:"2026-01-01", to:old.to, gradeCount:5 };
  const actor = { id:"qa", name:"Quản trị thử", role:"admin" };
  const price = saveFeePriceDraft(actor, scope, "gia.xlsx",
    { cells:[{ key:"Máy thử", name:"Máy thử", amount:0, prices:[260000] }], warnings:[] },db);
  const saved = saveFeeRule(actor,{...oldRule,...oldRule.rule},db);
  saveFeeRule(actor,{...newRule,...newRule.rule},db);
  assert.equal(activeFeePricing(db).rules.length,2);
  archiveExpiredFeePrices(now,db);
  archiveExpiredFeePrices(now,db);
  assert.equal(db.prepare("SELECT state FROM fee_price_versions WHERE id=?").get(price.id).state,"archived");
  assert.equal(db.prepare("SELECT payload FROM fee_price_versions WHERE id=?").get(price.id).payload,"[]");
  assert.equal(JSON.parse(db.prepare("SELECT payload FROM fee_price_archive WHERE id=?").get(price.id).payload)[0].prices[0],260000);
  assert.equal(db.prepare("SELECT data FROM fee_price_rules WHERE id=?").get(feeRuleKey(saved)),undefined);
  assert.deepEqual(JSON.parse(db.prepare("SELECT data FROM fee_price_rule_archive WHERE id=?").get(feeRuleKey(saved)).data),JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(activeFeePricing(db).rules.map(row=>row.value.program),["456"]);
});
