const { writeConfig, readSavedConfig } = require('./setup');
const { test } = require('node:test');
const assert = require('node:assert');

// The one place that checks env overrides are applied but never persisted (AGT-409).
writeConfig({ monitors: { ping: { intervalSeconds: 120 } }, retention: { days: 30 } });
process.env.OUTPOST_PING_INTERVAL = '45';
process.env.OUTPOST_WAN_IP_ENABLED = 'true';
process.env.OUTPOST_WAN_IP_INTERVAL = '600';

const { getConfig, updateConfig, reloadConfig } = require('../src/config');

test('env vars override an existing config.json without being persisted', () => {
  assert.strictEqual(getConfig().monitors.ping.intervalSeconds, 45);
  assert.strictEqual(getConfig().retention.days, 30);

  updateConfig({ retention: { days: 60 } });
  const saved = readSavedConfig();
  assert.strictEqual(saved.monitors.ping.intervalSeconds, 120);
  assert.strictEqual(saved.retention.days, 60);
});

test('WAN IP env vars apply over config.json and are not persisted', () => {
  assert.deepStrictEqual(getConfig().monitors.wanIp, { enabled: true, intervalSeconds: 600 });
  const saved = readSavedConfig();
  assert.notStrictEqual(saved.monitors?.wanIp?.enabled, true);

  delete process.env.OUTPOST_WAN_IP_ENABLED;
  delete process.env.OUTPOST_WAN_IP_INTERVAL;
  assert.deepStrictEqual(reloadConfig().monitors.wanIp, { enabled: false, intervalSeconds: 300 });
  process.env.OUTPOST_WAN_IP_ENABLED = 'true';
  process.env.OUTPOST_WAN_IP_INTERVAL = '600';
});

test('saving the whole config back does not persist env-overridden values', () => {
  const fromApi = structuredClone(getConfig());
  fromApi.retention.days = 45;

  updateConfig(fromApi);
  const saved = readSavedConfig();
  assert.strictEqual(saved.retention.days, 45);
  assert.strictEqual(saved.monitors.ping.intervalSeconds, 120);
  assert.strictEqual(saved.monitors.wanIp.enabled, false);
  assert.strictEqual(saved.monitors.wanIp.intervalSeconds, 300);
});
