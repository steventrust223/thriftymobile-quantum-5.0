'use strict';
// A local-only workbook prototype. It does not open files, Sheets, or a network.
const costNames = ['Inbound Freight', 'Outbound Freight', 'Repair', 'Parts', 'Accessories',
  'Marketplace Fees', 'Payment Fees', 'Packaging', 'Transport', 'Seller Taxes', 'Labor',
  'Return Reserve', 'Warranty Reserve'];
const evidenceNames = ['SKU', 'Condition', 'Ownership', 'Financing', 'Activation Lock', 'Blacklist'];
const scale = 10000n; // tax rates are restricted to four decimal places
const text = value => typeof value === 'string' && value.trim() !== '' && !/^unknown$/i.test(value.trim());
function money(value) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,6})\.\d{2}$/.test(value)) return null;
  const [dollars, cents] = value.split('.');
  return BigInt(dollars) * 100n + BigInt(cents);
}
function rate(value) {
  if (typeof value !== 'string' || !/^(?:0(?:\.\d{1,4})?|1(?:\.0{1,4})?)$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * scale + BigInt(fraction.padEnd(4, '0'));
}
function floorDiv(a, b) { return a >= 0n ? a / b : -((-a + b - 1n) / b); }
function dollarsFromScaledCents(value) { return Number(value) / Number(scale) / 100; }
function rowObject(headers, cells) {
  if (!Array.isArray(headers) || !Array.isArray(cells) || headers.length !== cells.length ||
      headers.some(h => !text(h)) || new Set(headers).size !== headers.length) {
    throw new Error('Invalid workbook header or row shape');
  }
  return Object.fromEntries(headers.map((header, i) => [header, cells[i]]));
}
function analyze(row) {
  const missing = [];
  function needText(key) { if (!text(row[key])) missing.push(key); }
  function needMoney(key, positive = false) {
    const value = money(row[key]);
    if (value === null || (positive && value === 0n)) missing.push(key);
    needText(key + ' Source');
    return value;
  }
  function needRate(key) {
    const value = rate(row[key]);
    if (value === null) missing.push(key);
    needText(key + ' Source');
    return value;
  }
  ['ID', 'Platform', 'Listing URL', 'Device Type', 'Model', 'Variant', 'Storage', 'Condition (Raw)'].forEach(needText);
  if (text(row['Device Type']) && !/iphone/i.test(row['Device Type'])) missing.push('iPhone device type');
  evidenceNames.forEach(name => {
    if (row[name + ' Verified'] !== true) missing.push(name + ' Verified');
    needText(name + ' Evidence Source');
  });
  if (row['Comparable Sales Verified'] !== true) missing.push('Comparable Sales Verified');
  if (!Number.isInteger(row['Comparable Sales Count']) || row['Comparable Sales Count'] < 3) missing.push('Comparable Sales Count');
  needText('Comparable Sales Evidence Source');
  const ask = needMoney('Asking Price', true);
  const expected = needMoney('Expected Sale Proceeds', true);
  const downside = needMoney('Downside Sale Proceeds', true);
  const expectedRate = needRate('Purchase Tax Rate');
  const downsideRate = needRate('Downside Purchase Tax Rate');
  const costs = {}, downCosts = {};
  costNames.forEach(name => { costs[name] = needMoney(name); downCosts[name] = needMoney('Downside ' + name); });
  if (expected !== null && downside !== null && downside > expected) missing.push('downside exceeds expected proceeds');
  if (missing.length) return { classification: 'insufficient', missing, qualifiedBuy: false };
  const sum = obj => Object.values(obj).reduce((a, b) => a + b, 0n);
  const baseOther = sum(costs), downOther = sum(downCosts);
  // Keep tax at exact sub-cent precision; only ceiling buy prices are floored to cents.
  const baseCost = ask * (scale + expectedRate) + baseOther * scale;
  const downCost = ask * (scale + downsideRate) + downOther * scale;
  const baseNet = expected * scale - baseCost;
  const downNet = downside * scale - downCost;
  const target = 10000n * scale; // $100 expressed in scaled cents
  const ceiling = (proceeds, other, tax, hurdle) => floorDiv((proceeds - other - hurdle) * scale, scale + tax);
  const expectedCeiling = ceiling(expected, baseOther, expectedRate, 10000n);
  const downsideCeiling = ceiling(downside, downOther, downsideRate, 10000n);
  const breakEven = ceiling(expected, baseOther, expectedRate, 0n);
  let classification;
  if (baseNet < 0n || expectedCeiling < 0n) classification = 'reject';
  else if (baseNet < target || downNet < 0n) classification = 'renegotiate';
  else if (downNet < target) classification = 'conditional';
  else classification = 'conservative';
  // Adapter for existing in-memory calculator; no sheet headers or workflows are changed.
  const toDollars = cents => Number(cents) / 100;
  const legacy = {
    'Device Type': row['Device Type'], Model: row.Model, Storage: row.Storage,
    'Asking Price': toDollars(ask), 'Expected Sale Proceeds': toDollars(expected),
    'Downside Sale Proceeds': toDollars(downside),
    'Purchase Tax Rate': Number(expectedRate) / Number(scale), 'Downside Purchase Tax Rate': Number(downsideRate) / Number(scale),
    'SKU Verified': true, 'Condition Verified': true, 'Ownership Verified': true,
    'Financing Clear': true, 'Activation Lock Clear': true, 'Blacklist Clear': true,
    'Comparable Sales Verified': true, 'Comparable Sales Count': row['Comparable Sales Count']
  };
  for (const [prefix, values] of [['', costs], ['Downside ', downCosts]]) {
    legacy[prefix + 'Inbound Shipping'] = toDollars(values['Inbound Freight']);
    legacy[prefix + 'Outbound Shipping'] = toDollars(values['Outbound Freight']);
    legacy[prefix + 'Selling Fees'] = toDollars(values['Marketplace Fees'] + values['Payment Fees']);
    legacy[prefix + 'Inspection and Repair'] = toDollars(values.Repair + values.Parts + values.Accessories);
    legacy[prefix + 'Labor'] = toDollars(values.Labor + values.Packaging + values.Transport);
    legacy[prefix + 'Seller Taxes'] = toDollars(values['Seller Taxes']);
    legacy[prefix + 'Return Reserve'] = toDollars(values['Return Reserve'] + values['Warranty Reserve']);
  }
  return { classification, qualifiedBuy: false, expectedNet: dollarsFromScaledCents(baseNet),
    downsideNet: dollarsFromScaledCents(downNet), expectedCeiling: toDollars(expectedCeiling),
    downsideCeiling: toDollars(downsideCeiling), breakEvenBuyPrice: toDollars(breakEven),
    roi: Number(baseNet) / Number(baseCost), margin: Number(baseNet) / Number(expected * scale), legacy };
}
module.exports = { analyze, rowObject, costNames, evidenceNames };
