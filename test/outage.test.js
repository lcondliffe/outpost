require('./setup');
const { test, beforeEach, afterEach, after } = require('node:test');
const assert = require('node:assert');
const db = require('../src/storage/database');
const { updateConfig, reloadConfig } = require('../src/config');
const { checkOutageConditions, getOutageStatus, resetCounters } = require('../src/monitors/outage');

// Defaults: 3 ping failures start an outage, 2 successes end it.
const fail = [{ success: false }];
const ok = [{ success: true }];

test.mock.method(console, 'log', () => {});
beforeEach(() => resetCounters());
afterEach(() => {
  updateConfig({ monitors: { ping: { enabled: true }, dns: { enabled: true } } });
  reloadConfig();
});
after(() => db.close());

test('outage starts after N consecutive ping failures and ends after M successes', () => {
  assert.strictEqual(checkOutageConditions(fail, ok).action, 'none');
  assert.strictEqual(checkOutageConditions(fail, ok).action, 'none');
  const started = checkOutageConditions(fail, ok);
  assert.strictEqual(started.action, 'started');
  assert.deepStrictEqual(started.affectedServices, ['ping']);
  assert.strictEqual(getOutageStatus().inOutage, true);

  assert.strictEqual(checkOutageConditions(ok, ok).action, 'none');
  const ended = checkOutageConditions(ok, ok);
  assert.strictEqual(ended.action, 'ended');
  assert.strictEqual(ended.outageId, started.outageId);
  assert.strictEqual(getOutageStatus().inOutage, false);
});

test('a success resets the failure streak', () => {
  checkOutageConditions(fail, ok);
  checkOutageConditions(fail, ok);
  checkOutageConditions(ok, ok);
  checkOutageConditions(fail, ok);
  assert.strictEqual(checkOutageConditions(fail, ok).action, 'none');
});

test('all DNS failing starts an outage immediately, and blocks recovery', () => {
  const started = checkOutageConditions(ok, fail);
  assert.strictEqual(started.action, 'started');
  assert.deepStrictEqual(started.affectedServices, ['dns']);

  checkOutageConditions(ok, fail);
  assert.strictEqual(checkOutageConditions(ok, fail).action, 'none');
  assert.strictEqual(checkOutageConditions(ok, ok).action, 'ended');
});

function disableMonitor(name) {
  updateConfig({ monitors: { [name]: { enabled: false } } });
  reloadConfig();
}

test('with DNS disabled, a ping outage ends on ping successes alone', () => {
  disableMonitor('dns');
  checkOutageConditions(fail, []);
  checkOutageConditions(fail, []);
  const started = checkOutageConditions(fail, []);
  assert.strictEqual(started.action, 'started');

  assert.strictEqual(checkOutageConditions(ok, []).action, 'none');
  const ended = checkOutageConditions(ok, []);
  assert.strictEqual(ended.action, 'ended');
  assert.strictEqual(ended.outageId, started.outageId);
});

test('with ping disabled, a DNS outage ends when DNS succeeds', () => {
  disableMonitor('ping');
  const started = checkOutageConditions([], fail);
  assert.strictEqual(started.action, 'started');
  assert.deepStrictEqual(started.affectedServices, ['dns']);

  const ended = checkOutageConditions([], ok);
  assert.strictEqual(ended.action, 'ended');
  assert.strictEqual(ended.outageId, started.outageId);
});

test('an enabled ping monitor with no results yet still blocks recovery', () => {
  checkOutageConditions(fail, ok);
  checkOutageConditions(fail, ok);
  assert.strictEqual(checkOutageConditions(fail, ok).action, 'started');

  assert.strictEqual(checkOutageConditions([], ok).action, 'none');
  assert.strictEqual(getOutageStatus().inOutage, true);
  checkOutageConditions(ok, ok);
  assert.strictEqual(checkOutageConditions(ok, ok).action, 'ended');
});

test('stale failures from a disabled monitor neither start nor reopen an outage', () => {
  disableMonitor('dns');
  assert.strictEqual(checkOutageConditions(ok, fail).action, 'none');
  assert.strictEqual(getOutageStatus().inOutage, false);

  updateConfig({ monitors: { dns: { enabled: true }, ping: { enabled: false } } });
  reloadConfig();
  for (let i = 0; i < 5; i++) {
    assert.strictEqual(checkOutageConditions(fail, ok).action, 'none');
  }
  assert.strictEqual(getOutageStatus().consecutivePingFailures, 0);
});
