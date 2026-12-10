require('./setup');
const { test, mock } = require('node:test');
const assert = require('node:assert');
const path = require('path');

// Stand in for the monitor so the test counts runs without pinging anything.
let pingRuns = 0;
const pingPath = require.resolve('../src/monitors/ping');
require.cache[pingPath] = {
  id: pingPath, filename: pingPath, loaded: true,
  exports: { runPingMonitor: async () => { pingRuns++; return []; } },
};

const { updateConfig } = require('../src/config');

// Next.js bundles a second copy of src/ into each API route; re-requiring
// after clearing the cache gives the same two-copy situation in one process.
function loadFreshCopy(modulePath) {
  const srcDir = path.resolve(__dirname, '../src') + path.sep;
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(srcDir) && key !== pingPath) delete require.cache[key];
  }
  return require(modulePath);
}

test('restart from a second module copy leaves exactly one scheduler (AGT-726)', () => {
  updateConfig({ monitors: { ping: { enabled: true }, dns: { enabled: false }, speedtest: { enabled: false } } });
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const serverCopy = loadFreshCopy('../src/scheduler');
  const routeCopy = loadFreshCopy('../src/scheduler');
  assert.notStrictEqual(serverCopy, routeCopy);
  try {
    serverCopy.startScheduler();
    routeCopy.restartScheduler();

    const intervalMs = require('../src/config').getConfig().monitors.ping.intervalSeconds * 1000;
    pingRuns = 0;
    mock.timers.tick(intervalMs);
    assert.strictEqual(pingRuns, 1);
  } finally {
    routeCopy.stopAllTasks();
    mock.timers.reset();
  }
});

test('a config reload in one module copy reaches the other', () => {
  const a = loadFreshCopy('../src/config');
  const b = loadFreshCopy('../src/config');
  assert.notStrictEqual(a, b);
  a.getConfig();
  a.updateConfig({ monitors: { ping: { intervalSeconds: 77 } } });
  b.reloadConfig();
  assert.strictEqual(a.getConfig().monitors.ping.intervalSeconds, 77);
});
