const assert = require("node:assert/strict");
const { test } = require("node:test");
const load = require("../scripts/pmh-runtime-loader.cjs");
const { lookupTradeinFeePreview, runTradeinFeePreview, tradeinFeePreviewSamples } = load("lib/tradein-fee-preview.ts");

test("uses the transaction date and rounds both directions away from zero", () => {
  const [october, , november] = tradeinFeePreviewSamples.map(sample => sample.imei);
  const octoberSale = lookupTradeinFeePreview(october);
  assert.equal(octoberSale.pricePeriod.to, "2026-10-31");
  assert.equal(lookupTradeinFeePreview(november).pricePeriod.from, "2026-11-01");
  const recovery = runTradeinFeePreview(october, "difference", octoberSale.oldModel, "3");
  assert.equal(recovery.actual.brand, 300_000);
  assert.equal(recovery.rawDifference, -500_500);
  assert.equal(recovery.amount, 501_000);
  assert.equal(recovery.direction, "recover");
  const payout = runTradeinFeePreview(october, "difference", octoberSale.oldModel, "1");
  assert.equal(payout.actual.brand, 330_000);
  assert.equal(payout.amount, 521_000);
  assert.equal(payout.direction, "pay");
  assert.equal(runTradeinFeePreview(november, "difference", octoberSale.oldModel, "2").direction, "none");
});

test("uses program-specific exclusions and rejects Loại 5+ for five-grade catalogs", () => {
  const [android, apple] = tradeinFeePreviewSamples.map(sample => sample.imei);
  const appleSale = lookupTradeinFeePreview(apple);
  assert.equal(appleSale.availableModels[0].grades.includes("5+"), false);
  assert.ok(lookupTradeinFeePreview(android).availableModels[0].grades.includes("5+"));
  const price = runTradeinFeePreview(apple, "difference", appleSale.oldModel, "1");
  assert.equal(price.actual.brand, 0);
  assert.equal(price.brandBlocked, true);
  assert.throws(() => runTradeinFeePreview(apple, "difference", appleSale.oldModel, "5+"), /5 loại/);
  assert.throws(() => runTradeinFeePreview(apple, "difference", "__proto__", "2"), /Xin chọn tên máy/);
});

test("return uses original proceeds and shortage uses date-matched list price", () => {
  const [october, , november] = tradeinFeePreviewSamples.map(sample => sample.imei);
  assert.deepEqual(runTradeinFeePreview(october, "return", "", ""), { mode: "return", beforeRounding: 2_860_500, amount: 2_861_000 });
  assert.deepEqual(runTradeinFeePreview(october, "shortage", "", ""), { mode: "shortage", beforeRounding: 4_701_500, amount: 4_702_000 });
  assert.deepEqual(runTradeinFeePreview(november, "shortage", "", ""), { mode: "shortage", beforeRounding: 4_601_500, amount: 4_602_000 });
  assert.deepEqual(runTradeinFeePreview(october, "risk", "", ""), { mode: "risk", beforeRounding: 0, amount: 0 });
  assert.equal(lookupTradeinFeePreview("123456789123456"), null);
});
