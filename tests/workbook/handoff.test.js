'use strict';
// No network, Apps Script services, triggers, or real workbook access.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { analyze, rowObject, costNames, evidenceNames } = require('./offline-handoff');
const fixture = JSON.parse(fs.readFileSync('tests/workbook/fixture.json', 'utf8'));
const row = rowObject(fixture.headers, fixture.rows[0]);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);
const result = analyze(row);
assert.equal(result.classification, 'conditional');
assert.equal(result.qualifiedBuy, false);
near(result.expectedNet, 120); near(result.downsideNet, 34);
near(result.expectedCeiling, 318.18); near(result.downsideCeiling, 241.07);
near(result.breakEvenBuyPrice, 409.09); near(result.roi, 120 / 480); near(result.margin, 120 / 600);
const atAsk = price => analyze({ ...row, 'Asking Price': price });
assert.equal(atAsk('241.07').classification, 'conservative');
assert.ok(atAsk('241.07').downsideNet >= 100);
assert.equal(atAsk('241.08').classification, 'conditional');
assert.ok(atAsk('241.08').downsideNet < 100);
assert.ok(atAsk('318.18').expectedNet >= 100);
assert.ok(atAsk('318.19').expectedNet < 100);
assert.equal(atAsk('318.19').classification, 'renegotiate');
assert.ok(atAsk('409.09').expectedNet >= 0);
assert.ok(atAsk('409.10').expectedNet < 0);
assert.equal(atAsk('409.10').classification, 'reject');
// Exact equality, not just a rounding-near-boundary case, in both scenarios.
const exact = { ...row, 'Purchase Tax Rate': '0', 'Downside Purchase Tax Rate': '0',
  'Expected Sale Proceeds': '550.00', 'Asking Price': '270.00' };
const equality = analyze(exact);
near(equality.downsideNet, 100); near(equality.downsideCeiling, 270);
assert.equal(equality.classification, 'conservative');
const exactExpected = analyze({ ...exact, 'Asking Price': '300.00' });
near(exactExpected.expectedNet, 100); near(exactExpected.expectedCeiling, 300);
assert.equal(exactExpected.classification, 'conditional');
assert.equal(analyze({ ...exact, 'Asking Price': '300.01' }).classification, 'renegotiate');
const fields = ['Asking Price', 'Expected Sale Proceeds', 'Downside Sale Proceeds',
  'Purchase Tax Rate', 'Downside Purchase Tax Rate', ...costNames, ...costNames.map(n => 'Downside ' + n)];
for (const key of fields) {
  for (const value of ['', undefined, null, '-1.00']) assert.equal(analyze({ ...row, [key]: value }).classification, 'insufficient', `${key}=${value}`);
  assert.equal(analyze({ ...row, [key + ' Source']: '' }).classification, 'insufficient', key + ' source');
}
for (const name of evidenceNames) {
  for (const value of [undefined, false, 'true']) assert.equal(analyze({ ...row, [name + ' Verified']: value }).classification, 'insufficient');
  assert.equal(analyze({ ...row, [name + ' Evidence Source']: '' }).classification, 'insufficient');
}
for (const key of ['Model', 'Variant', 'Storage', 'Condition (Raw)', 'Listing URL', 'Comparable Sales Evidence Source'])
  assert.equal(analyze({ ...row, [key]: '' }).classification, 'insufficient', key);
assert.equal(analyze({ ...row, 'Comparable Sales Verified': false }).classification, 'insufficient');
assert.equal(analyze({ ...row, 'Comparable Sales Count': 2 }).classification, 'insufficient');
assert.equal(analyze({ ...row, 'Downside Sale Proceeds': '601.00' }).classification, 'insufficient');
assert.throws(() => rowObject(['A', 'A'], [1, 2]));
assert.throws(() => rowObject(['A'], []));
// The real repository analysis and verdict code runs on the adapted synthetic row
// with strictly in-memory Apps Script stubs. Capture the actual verdict row.
let written;
const context = vm.createContext({
  TM_parsePrice: v => typeof v === 'number' ? v : Number(v) || 0,
  TM_DEAL_THRESHOLDS: { MAX_DISTANCE: 100, REGIONAL_DISTANCE: 50, MAX_ACCEPTABLE_RISK: 7,
    HOT_DEAL_MARGIN: .35, HOT_DEAL_MIN_PROFIT: 100, MEDIUM_RISK: 5,
    SOLID_DEAL_MARGIN: .2, SOLID_DEAL_MIN_PROFIT: 50, MARGINAL_DEAL_MARGIN: .1, MARGINAL_DEAL_MIN_PROFIT: 25 },
  TM_SCORE_WEIGHTS: { PROFIT_AMOUNT: .25, PROFIT_MARGIN: .3, RISK_INVERSE: .2, MARKET_ADVANTAGE: .15, HOT_SELLER: .1 },
  TM_ACTIONS: { PASS: 'PASS', HOLD: 'HOLD', CALL: 'CALL', TEXT: 'TEXT' },
  TM_SHEETS: { MASTER_DEVICE_DB: 'MASTER', VERDICT: 'VERDICT' },
  TM_LOG_TYPES: { INFO: 'INFO', ANALYSIS: 'ANALYSIS', SUCCESS: 'SUCCESS' },
  TM_logEvent: () => {}, TM_showToast: () => {}, TM_showAlert: () => {}, TM_getSettingsMap: () => ({}),
  SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: () => ({ getLastRow: () => 2 }) }) },
  TM_sheetToObjects: () => [result.legacy], TM_clearAndPopulate: (_s, _h, data) => { written = data; }, TM_HEADERS_VERDICT: []
});
vm.runInContext(fs.readFileSync('TM_analysis.gs', 'utf8'), context);
vm.runInContext(fs.readFileSync('TM_verdict.gs', 'utf8'), context);
context.TM_applyVerdictFormatting = () => {};
const existing = context.TM_analyzeDevice(result.legacy, {});
near(existing.expectedProfit, result.expectedNet); near(existing.downsideNet, result.downsideNet);
near(existing.mao, result.expectedCeiling); near(existing.roi, result.roi);
near(existing.profitMarginPercent, result.margin); near(existing.breakEvenBuyPrice, result.breakEvenBuyPrice);
context.TM_rebuildVerdictSheet();
assert.equal(written.length, 1); near(written[0][8], 120); near(written[0][9], .2);
assert.equal(written[0][19], '');
assert.equal(typeof existing.dealScore, 'number');
assert.equal(existing.scoreMeets85, existing.dealScore >= 85);
assert.equal(existing.status, 'CANDIDATE FOR REVIEW'); // legacy has no downside $100 gate
assert.equal(result.classification, 'conditional'); // fixture applies the independent downside gate
console.log('PASS: synthetic workbook import -> offline verdict -> repository analysis/verdict; both $100 ceilings, exact-cent boundaries, ROI/margin/break-even, score separation, missing fields and sources.');
