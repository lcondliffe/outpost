const { test } = require('node:test');
const assert = require('node:assert');
const { resolvePort } = require('../src/port');

test('OUTPOST_PORT wins over PORT', () => {
  assert.strictEqual(resolvePort({ OUTPOST_PORT: '8080', PORT: '3000' }), 8080);
});

test('PORT is used when OUTPOST_PORT is unset', () => {
  assert.strictEqual(resolvePort({ PORT: '4000' }), 4000);
});

test('defaults to 3000', () => {
  assert.strictEqual(resolvePort({}), 3000);
});
