require('./setup');
const { test } = require('node:test');
const assert = require('node:assert');
const { validateConfig, updateConfig, getConfig, DEFAULT_CONFIG } = require('../src/config');

test('default config is valid', () => {
  assert.deepStrictEqual(validateConfig(DEFAULT_CONFIG), []);
});

test('validateConfig rejects out-of-range values', () => {
  const errors = validateConfig({
    monitors: {
      ping: {
        intervalSeconds: 10,
        packetCount: 11,
        targets: Array.from({ length: 11 }, () => ({ host: '8.8.8.8' })),
      },
      speedtest: { intervalHours: 25 },
      dns: {
        intervalSeconds: 30,
        servers: Array.from({ length: 6 }, () => ({ address: '1.1.1.1' })),
      },
    },
    retention: { days: 6 },
  });
  assert.deepStrictEqual(errors, [
    'Ping interval (seconds) must be an integer between 30 and 900',
    'Maximum 10 ping targets allowed',
    'Ping packet count must be an integer between 1 and 10',
    'Speedtest interval (hours) must be an integer between 1 and 24',
    'DNS interval (seconds) must be an integer between 60 and 1800',
    'Maximum 5 DNS servers allowed',
    'Retention (days) must be an integer between 7 and 365',
  ]);
});

test('validateConfig rejects non-numeric and fractional values that are in range', () => {
  assert.deepStrictEqual(validateConfig({
    monitors: {
      ping: { intervalSeconds: 'abc', packetCount: 2.5 },
      speedtest: { intervalHours: '2' },
      dns: { intervalSeconds: 90.5 },
    },
    retention: { days: '30' },
    alerts: { cooldownMinutes: '5', degradedChecks: 1.5, latencyThresholdMs: '100' },
  }), [
    'Ping interval (seconds) must be an integer between 30 and 900',
    'Ping packet count must be an integer between 1 and 10',
    'Speedtest interval (hours) must be an integer between 1 and 24',
    'DNS interval (seconds) must be an integer between 60 and 1800',
    'Retention (days) must be an integer between 7 and 365',
    'Alert cooldownMinutes must be an integer between 1 and 1440',
    'Alert degradedChecks must be an integer between 1 and 60',
    'Alert latencyThresholdMs must be 0 (off) or a positive number',
  ]);
});

test('validateConfig rejects non-boolean enabled flags', () => {
  assert.deepStrictEqual(
    validateConfig({ monitors: { ping: { enabled: 'yes' }, wanIp: { enabled: 1 } } }),
    ['Monitor ping enabled must be true or false', 'Monitor wanIp enabled must be true or false'],
  );
});

test('validateConfig rejects invalid ping targets and DNS server addresses', () => {
  assert.deepStrictEqual(validateConfig({
    monitors: { ping: { targets: [{}] }, dns: { servers: [{}] } },
  }), [
    'Invalid ping target "undefined": must be a hostname or IP',
    'Invalid DNS server "undefined": must be an IP address',
  ]);
});

test('validateConfig accepts boundary values', () => {
  assert.deepStrictEqual(
    validateConfig({ monitors: { ping: { intervalSeconds: 30 }, dns: { intervalSeconds: 1800 } }, retention: { days: 365 } }),
    [],
  );
});

test('updateConfig deep-merges partial config and persists it', () => {
  const updated = updateConfig({ monitors: { ping: { intervalSeconds: 120 } } });
  assert.strictEqual(updated.monitors.ping.intervalSeconds, 120);
  // siblings survive the merge
  assert.deepStrictEqual(updated.monitors.ping.targets, DEFAULT_CONFIG.monitors.ping.targets);
  assert.deepStrictEqual(updated.monitors.dns, DEFAULT_CONFIG.monitors.dns);
  assert.strictEqual(getConfig().monitors.ping.intervalSeconds, 120);
});

test('updateConfig throws and does not persist invalid config', () => {
  assert.throws(() => updateConfig({ retention: { days: 1 } }), /Retention \(days\) must be an integer between/);
  assert.notStrictEqual(require('../src/config').reloadConfig().retention.days, 1);
});
