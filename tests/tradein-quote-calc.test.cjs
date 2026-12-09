const assert = require('node:assert/strict');
const { test } = require('node:test');
const load = require('../scripts/pmh-runtime-loader.cjs');
const { parseTradeinSalePrice, formatTradeinSaleInput, calculateTradeinTopUp, parseTradeinCompareIds } = load('lib/tradein-quote-calc.ts');

test('sale price input accepts dotted digits and rejects empty or out-of-range values', () => {
  assert.equal(parseTradeinSalePrice('12.990.000'), 12_990_000);
  assert.equal(parseTradeinSalePrice('12 990 000 ₫'), 12_990_000);
  assert.equal(parseTradeinSalePrice(''), null);
  assert.equal(parseTradeinSalePrice('99.999'), null);
  assert.equal(parseTradeinSalePrice('1.000.000.001'), null);
  assert.equal(parseTradeinSalePrice('99999999999'), null);
  assert.equal(formatTradeinSaleInput('0012990000x'), '12.990.000');
  assert.equal(formatTradeinSaleInput('abc'), '');
});
test('top-up pairs the smallest payment with the largest total', () => {
  assert.deepEqual(calculateTradeinTopUp(20_000_000, { min: 5_125_000, max: 5_695_000 }), { min: 14_305_000, max: 14_875_000, kind: 'pay' });
  assert.deepEqual(calculateTradeinTopUp(5_000_000, { min: 5_125_000, max: 5_695_000 }), { min: -695_000, max: -125_000, kind: 'surplus' });
  assert.deepEqual(calculateTradeinTopUp(5_400_000, { min: 5_125_000, max: 5_695_000 }), { min: -295_000, max: 275_000, kind: 'mixed' });
  assert.equal(calculateTradeinTopUp(5_695_000, { min: 5_125_000, max: 5_695_000 }).kind, 'pay');
});
test('compare ids keep the old single-id URL and drop duplicates, unknown ids and extras', () => {
  const valid = ['new-1', 'new-2', 'new-3', 'new-4'];
  assert.deepEqual(parseTradeinCompareIds('new-2', valid), ['new-2']);
  assert.deepEqual(parseTradeinCompareIds('new-2,new-2,gone,new-1,new-3,new-4', valid), ['new-2', 'new-1', 'new-3']);
  assert.deepEqual(parseTradeinCompareIds(null, valid), []);
  assert.deepEqual(parseTradeinCompareIds(' , ', valid), []);
});
