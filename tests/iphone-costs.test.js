'use strict';
// Offline tests: load only inspected, declaration-only Apps Script source into
// a sandbox with in-memory stubs. No Sheets, providers, triggers, or network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = vm.createContext({
  TM_parsePrice: v => typeof v === 'number' ? v : Number(v) || 0,
  TM_DEAL_THRESHOLDS: { MAX_DISTANCE: 100, REGIONAL_DISTANCE: 50, MAX_ACCEPTABLE_RISK: 7,
    HOT_DEAL_MARGIN: 0.35, HOT_DEAL_MIN_PROFIT: 100, MEDIUM_RISK: 5,
    SOLID_DEAL_MARGIN: 0.20, SOLID_DEAL_MIN_PROFIT: 50,
    MARGINAL_DEAL_MARGIN: 0.10, MARGINAL_DEAL_MIN_PROFIT: 25 },
  TM_SCORE_WEIGHTS: { PROFIT_AMOUNT: 0.25, PROFIT_MARGIN: 0.30, RISK_INVERSE: 0.20,
    MARKET_ADVANTAGE: 0.15, HOT_SELLER: 0.10 },
  TM_ACTIONS: { PASS: 'PASS', HOLD: 'HOLD', CALL: 'CALL', TEXT: 'TEXT' },
  TM_SHEETS: { MASTER_DEVICE_DB: 'MASTER', VERDICT: 'VERDICT' },
  TM_LOG_TYPES: { INFO: 'INFO', ANALYSIS: 'ANALYSIS', SUCCESS: 'SUCCESS' },
  TM_logEvent: () => {}, TM_showToast: () => {}, TM_showAlert: () => {},
  TM_applyVerdictFormatting: () => {}, TM_getSettingsMap: () => ({})
});
vm.runInContext(fs.readFileSync('TM_analysis.gs', 'utf8'), context);
vm.runInContext(fs.readFileSync('TM_verdict.gs', 'utf8'), context);
// Override formatting: the declaration loaded above otherwise shadows the stub.
context.TM_applyVerdictFormatting = () => {};
const base = {
  'Device Type': 'iPhone', 'Model': 'iPhone 13', 'Storage': '128 GB',
  'Final Grade': 'A', 'Carrier': 'Unlocked', 'Hot Seller?': 'YES', 'Matched Buyback Value': 600,
  'SKU Verified': true, 'Condition Verified': true, 'Ownership Verified': true,
  'Financing Clear': true, 'Activation Lock Clear': true, 'Blacklist Clear': true,
  'Comparable Sales Verified': true, 'Comparable Sales Count': 3,
  'Asking Price': 300, 'Expected Sale Proceeds': 600, 'Downside Sale Proceeds': 550,
  'Purchase Tax Rate': 0.10, 'Downside Purchase Tax Rate': 0.12,
  'Inbound Shipping': 10, 'Downside Inbound Shipping': 15,
  'Selling Fees': 60, 'Downside Selling Fees': 50,
  'Seller Taxes': 5, 'Downside Seller Taxes': 5,
  'Outbound Shipping': 20, 'Downside Outbound Shipping': 25,
  'Inspection and Repair': 15, 'Downside Inspection and Repair': 30,
  'Labor': 30, 'Downside Labor': 40,
  'Return Reserve': 10, 'Downside Return Reserve': 15
};
const analyze = d => context.TM_analyzeDevice(d, {});
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);
const r = analyze(base);
near(r.expectedProfit, 120); // 600 - (300 + 30 tax + 150 other)
near(r.downsideNet, 34); // 550 - (300 + 36 tax + 180 other)
near(r.roi, 120 / 480); // net / all acquisition and disposition costs
near(r.profitMarginPercent, 120 / 600); // net / gross retained proceeds
near(r.breakEvenBuyPrice, 409.09); // (600 - 150) / 1.10, floored
near(r.mao, 318.18); // (600 - 150 - 100) / 1.10, floored
assert.equal(r.status, 'CANDIDATE FOR REVIEW');
assert.equal(r.qualifiedBuy, false); // never authorizes purchasing
assert.equal(r.profitMeets100, true);
assert.equal(typeof r.dealScore, 'number');
assert.equal(r.scoreMeets85, r.dealScore >= 85);
assert.ok(analyze({ ...base, 'Asking Price': r.mao }).expectedProfit >= 100);
assert.ok(analyze({ ...base, 'Asking Price': r.mao + 0.01 }).expectedProfit < 100);
assert.ok(analyze({ ...base, 'Asking Price': r.breakEvenBuyPrice }).expectedProfit >= 0);
assert.ok(analyze({ ...base, 'Asking Price': r.breakEvenBuyPrice + 0.01 }).expectedProfit < 0);
assert.equal(analyze({ ...base, 'Asking Price': 350 }).status, 'PASS');
assert.equal(analyze({ ...base, 'Downside Sale Proceeds': 510 }).status, 'PASS');
const fields = ['Asking Price', 'Expected Sale Proceeds', 'Downside Sale Proceeds',
  'Purchase Tax Rate', 'Downside Purchase Tax Rate', 'Inbound Shipping', 'Downside Inbound Shipping',
  'Selling Fees', 'Downside Selling Fees', 'Seller Taxes', 'Downside Seller Taxes',
  'Outbound Shipping', 'Downside Outbound Shipping', 'Inspection and Repair',
  'Downside Inspection and Repair', 'Labor', 'Downside Labor', 'Return Reserve', 'Downside Return Reserve'];
for (const key of fields) for (const value of [undefined, '', null, -1, NaN, 'unknown']) {
  const held = analyze({ ...base, [key]: value });
  assert.equal(held.status, 'HOLD', `${key}=${value}`);
  assert.equal(held.expectedProfit, null);
  assert.equal(held.qualifiedBuy, false);
}
for (const key of ['SKU Verified', 'Condition Verified', 'Ownership Verified', 'Financing Clear',
  'Activation Lock Clear', 'Blacklist Clear', 'Comparable Sales Verified']) {
  for (const value of [undefined, false, 'unknown', 'YES']) {
    const held = analyze({ ...base, [key]: value });
    assert.equal(held.status, 'HOLD', `${key}=${value}`);
    assert.equal(held.dealClass, 'PASS');
    assert.equal(held.qualifiedBuy, false);
  }
}
for (const changes of [ { Model: '' }, { Model: '  ' }, { Storage: 'Unknown' }, { 'Comparable Sales Count': 2 },
  { 'Final Grade': 'BLACKLISTED' }, { 'Downside Sale Proceeds': 601 },
  { 'Purchase Tax Rate': 1.1 } ]) assert.equal(analyze({ ...base, ...changes }).status, 'HOLD');
// A high ranking cannot substitute for the $100 hurdle. Explicit zeros are allowed.
const tiny = { ...base, 'Asking Price': 1, 'Expected Sale Proceeds': 99, 'Downside Sale Proceeds': 90 };
for (const key of fields) if (!['Asking Price', 'Expected Sale Proceeds', 'Downside Sale Proceeds'].includes(key)) tiny[key] = 0;
const highScore = analyze(tiny);
assert.ok(highScore.dealScore >= 85);
assert.equal(highScore.scoreMeets85, true);
assert.equal(highScore.profitMeets100, false);
assert.equal(highScore.status, 'PASS');
assert.equal(highScore.expectedProfit, 98);
// A stale HOT DEAL without inputs is re-evaluated on verdict rebuild, using
// exclusively in-memory sheet stubs; no auto-message is produced.
let written;
context.SpreadsheetApp = { getActiveSpreadsheet: () => ({ getSheetByName: () => ({ getLastRow: () => 2 }) }) };
context.TM_sheetToObjects = () => [{ 'Device Type': 'iPhone', 'Model': 'iPhone 13',
  'Asking Price': 100, 'Deal Class': 'HOT DEAL', 'Expected Profit': 999, 'Risk Score': 1 }];
context.TM_clearAndPopulate = (_sheet, _headers, rows) => { written = rows; };
context.TM_HEADERS_VERDICT = [];
context.TM_rebuildVerdictSheet();
assert.equal(written.length, 1);
assert.equal(written[0][1], null); // score unknown, not zero
assert.equal(written[0][8], null); // expected net unknown
assert.equal(written[0][10], 'PASS');
assert.equal(written[0][15], 'PASS');
assert.equal(written[0][19], '');
console.log('PASS: actual ask, base/downside net, ceiling boundaries, ROI/margin/break-even, missing evidence/costs, score independence, stale verdict.');
