require('./setup');
const { test } = require('node:test');
const assert = require('node:assert');
const {
  getContract, thresholdMbps, isBelow, evaluateResult, summarizeRange, monthlySummary,
} = require('../src/contract');
const { validateConfig, DEFAULT_CONFIG } = require('../src/config');

const contract = getContract({ contract: { downloadMbps: 100, uploadMbps: 20, thresholdPercent: 70 } });
const ts = (d) => Date.UTC(2026, 10, d, 12);
const row = (day, dl, ul, success = 1) => ({ timestamp: ts(day), success, download_mbps: dl, upload_mbps: ul });

const FIXTURE = [
  row(1, 95, 19),    // ok
  row(2, 70, 14),    // exactly at threshold on both: not below
  row(3, 69.9, 19),  // download below
  row(4, 90, 13.9),  // upload below
  row(5, null, null, 0), // failed test: excluded
  row(6, 40, null),  // upload-only failure: download judged (below)
  row(7, 100, 20),
];

test('defaults leave the feature off and are valid config', () => {
  assert.deepStrictEqual(DEFAULT_CONFIG.contract, { downloadMbps: 0, uploadMbps: 0, thresholdPercent: 70 });
  assert.deepStrictEqual(validateConfig(DEFAULT_CONFIG), []);
  assert.strictEqual(getContract(DEFAULT_CONFIG).enabled, false);
  assert.strictEqual(getContract(undefined).enabled, false);
});

test('getContract sanitises bad values', () => {
  const c = getContract({ contract: { downloadMbps: -5, uploadMbps: 'x', thresholdPercent: 500 } });
  assert.deepStrictEqual(c, { downloadMbps: 0, uploadMbps: 0, thresholdPercent: 70, enabled: false });
});

test('threshold maths and boundary', () => {
  assert.strictEqual(thresholdMbps(contract, 'download'), 70);
  assert.strictEqual(thresholdMbps(contract, 'upload'), 14);
  assert.strictEqual(isBelow(70, contract, 'download'), false);
  assert.strictEqual(isBelow(69.99, contract, 'download'), true);
  assert.strictEqual(isBelow(null, contract, 'download'), null);
});

test('unset baseline: nothing flagged, no summary', () => {
  const off = getContract({});
  assert.strictEqual(thresholdMbps(off, 'download'), null);
  assert.strictEqual(evaluateResult(row(1, 1, 1), off).evaluated, false);
  assert.deepStrictEqual(summarizeRange(FIXTURE, off), { enabled: false, total: 0, below: 0, text: null });
});

test('one direction configured only judges that direction', () => {
  const dlOnly = getContract({ contract: { downloadMbps: 100 } });
  const e = evaluateResult(row(1, 90, 0.1), dlOnly);
  assert.deepStrictEqual(e, { evaluated: true, below: false, downloadBelow: false, uploadBelow: null });
});

test('evaluateResult: failed test and upload-only failure', () => {
  assert.strictEqual(evaluateResult(row(5, null, null, 0), contract).evaluated, false);
  const e = evaluateResult(row(6, 40, null), contract);
  assert.deepStrictEqual(e, { evaluated: true, below: true, downloadBelow: true, uploadBelow: null });
  const ok = evaluateResult(row(6, 90, null), contract);
  assert.strictEqual(ok.below, false);
});

test('summarizeRange counts X of Y, excluding failed tests', () => {
  const s = summarizeRange(FIXTURE, contract);
  assert.deepStrictEqual(s, { enabled: true, total: 6, below: 3, text: '3 of 6 tests below threshold' });
});

test('summarizeRange with no data', () => {
  const s = summarizeRange([], contract);
  assert.strictEqual(s.total, 0);
  assert.strictEqual(s.below, 0);
  assert.match(s.text, /No tests/);
  assert.strictEqual(summarizeRange([row(1, 50, 5)], contract).text, '1 of 1 test below threshold');
});

test('monthlySummary: worst, median, percent below, month bounds', () => {
  const outside = [{ ...row(1, 1, 1), timestamp: Date.UTC(2026, 9, 31, 23, 59) }, { ...row(1, 1, 1), timestamp: Date.UTC(2026, 11, 1) }];
  const m = monthlySummary([...FIXTURE, ...outside], contract, 2026, 11);
  assert.strictEqual(m.tests, 6);
  assert.strictEqual(m.download.samples, 6);
  assert.strictEqual(m.download.worstMbps, 40);
  assert.strictEqual(m.download.medianMbps, 80); // 40,69.9,70,90,95,100
  assert.strictEqual(m.download.percentBelow, (2 / 6) * 100);
  assert.strictEqual(m.upload.samples, 5); // upload-only failure has no sample
  assert.strictEqual(m.upload.worstMbps, 13.9);
  assert.strictEqual(m.upload.medianMbps, 19);
  assert.strictEqual(m.upload.percentBelow, 20);
});

test('monthlySummary: no data and unset baseline', () => {
  const empty = monthlySummary([], contract, 2026, 11);
  assert.strictEqual(empty.tests, 0);
  assert.strictEqual(empty.download.worstMbps, null);
  assert.strictEqual(empty.download.medianMbps, null);
  assert.strictEqual(empty.download.percentBelow, null);
  const off = monthlySummary(FIXTURE, getContract({}), 2026, 11);
  assert.strictEqual(off.enabled, false);
  assert.strictEqual(off.download.percentBelow, null);
  assert.strictEqual(off.download.worstMbps, 40);
});

test('config validation of contract fields', () => {
  const errors = validateConfig({ contract: { downloadMbps: -1, uploadMbps: 'fast', thresholdPercent: 0 } });
  assert.strictEqual(errors.length, 3);
  assert.deepStrictEqual(validateConfig({ contract: { downloadMbps: 500, uploadMbps: 50, thresholdPercent: 100 } }), []);
});
