const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Workbook } = require("exceljs");
const load = require("../scripts/pmh-runtime-loader.cjs");
const { feeBulkGuide, feeDataGuide, feePriceGuide, feeRuleGuide } = load("lib/tradein-fee-import-guide.ts");
const { buildFeeImportWorkbook } = load("lib/tradein-fee-template.ts");
const { isFeeMobileDevice } = load("lib/tradein-fee-device.ts");

test("each import template includes per-column help and keeps sample rows out of the import sheet", async () => {
  for (const guide of [feeBulkGuide, feeDataGuide, feeRuleGuide, feePriceGuide("model", 5),
    feePriceGuide("model", 6), feePriceGuide("list", 0)]) {
    const workbook = new Workbook();
    await workbook.xlsx.load(Buffer.from(await buildFeeImportWorkbook(guide)));
    const source = workbook.worksheets[0];
    const help = workbook.getWorksheet("HUONG_DAN");
    assert.equal(source.name, guide.sheet);
    assert.deepEqual(source.getRow(1).values.slice(1), guide.columns.map(column => column.key));
    assert.equal(source.actualRowCount, 1);
    for (const [index, column] of guide.columns.entries()) {
      assert.ok(source.getCell(1, index + 1).note);
      assert.equal(help.getCell(index + 2, 1).value, column.key);
      assert.equal(help.getCell(index + 2, 2).value, column.detail);
    }
    if (guide !== feeBulkGuide) continue;
    assert.equal(source.getCell("A2").numFmt, "@");
    assert.equal(source.getCell("B51").dataValidation.type, "list");
    assert.match(source.getCell("C2").dataValidation.formulae[0], /LOẠI 5\+/);
    assert.equal(workbook.getWorksheet("VI_DU").getCell("B3").value, "LECH_PHI");
  }
});

test("the fee tool identifies phones and tablets independently of the window width", () => {
  assert.ok(isFeeMobileDevice(new Headers({"user-agent":"Mozilla/5.0 (Linux; Android 13; Tablet)"})));
  assert.ok(isFeeMobileDevice(new Headers({"user-agent":"Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)"})));
  assert.ok(isFeeMobileDevice(new Headers({"sec-ch-ua-mobile":"?1"})));
  assert.ok(isFeeMobileDevice(new Headers({
    "user-agent":"Mozilla/5.0 (X11; Linux x86_64)", "sec-ch-ua-mobile":"?0", "sec-ch-ua-platform":'"Android"',
  })));
  assert.equal(isFeeMobileDevice(new Headers({"sec-ch-ua-mobile":"?0","sec-ch-ua-platform":'"Windows"'})), false);
  assert.equal(isFeeMobileDevice(new Headers({"user-agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64)","sec-ch-ua-mobile":"?0"})), false);
});
