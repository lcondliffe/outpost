const { writeConfig } = require('./setup');
const { test } = require('node:test');
const assert = require('node:assert');

// An existing install's config.json from before AGT-422: no degradation block.
writeConfig({ monitors: { ping: { intervalSeconds: 120 } }, alerts: { cooldownMinutes: 45 } });
process.env.OUTPOST_DEGRADATION_LOSS_PERCENT = '7.5';

const { getConfig, updateConfig, validateConfig, DEFAULT_CONFIG, CONSTRAINTS } = require('../src/config');
const { DEFAULT_POLICY, POLICY_RANGES } = require('../src/monitors/degradation');

// The values themselves are checked in degradation.test.js.
test('config defaults are the degradation policy defaults', () => {
  assert.deepStrictEqual(DEFAULT_CONFIG.degradation, DEFAULT_POLICY);
});

test('existing settings are kept and the new block is filled from defaults', () => {
  const config = getConfig();
  assert.strictEqual(config.monitors.ping.intervalSeconds, 120);
  assert.strictEqual(config.alerts.cooldownMinutes, 45);
  assert.strictEqual(config.degradation.windowMinutes, 30);
  assert.strictEqual(config.degradation.minTargets, 2);
});

test('env override accepts a decimal loss threshold', () => {
  assert.strictEqual(getConfig().degradation.lossThresholdPercent, 7.5);
});

test('validation rejects out-of-range degradation settings', () => {
  const bad = (degradation) => validateConfig({ degradation });
  assert.deepStrictEqual(bad({ windowMinutes: 30, lossThresholdPercent: 5, minTargets: 2, minCoverage: 0.9 }), []);
  assert.strictEqual(bad({ windowMinutes: 2 }).length, 1);
  assert.strictEqual(bad({ windowMinutes: 30.5 }).length, 1);
  assert.strictEqual(bad({ lossThresholdPercent: -1 }).length, 1);
  assert.strictEqual(bad({ lossThresholdPercent: '5' }).length, 1);
  assert.strictEqual(bad({ minTargets: 0 }).length, 1);
  assert.strictEqual(bad({ minCoverage: 0 }).length, 1);
  assert.strictEqual(bad({ minCoverage: 1.5 }).length, 1);
  assert.strictEqual(bad({ staleAfterIntervals: 0 }).length, 1);
  assert.deepStrictEqual(bad({ lossThresholdPercent: 5, recoveryLossThresholdPercent: null }), []);
  assert.deepStrictEqual(bad({ lossThresholdPercent: 5, recoveryLossThresholdPercent: 2 }), []);
  assert.strictEqual(bad({ lossThresholdPercent: 5, recoveryLossThresholdPercent: 6 }).length, 1);
  assert.throws(() => updateConfig({ degradation: { minTargets: 99 } }), /Invalid configuration/);
});

test('config validation and the runtime fallback use the same bounds', () => {
  for (const [key, { min, max }] of Object.entries(POLICY_RANGES)) {
    assert.deepStrictEqual(CONSTRAINTS.degradation[key], { min, max }, key);
  }
});
