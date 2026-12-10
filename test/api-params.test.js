const { test } = require('node:test');
const assert = require('node:assert');
const { parseRange, parseBucket, parseLimit } = require('../src/api-params');

const params = (query) => new URLSearchParams(query);
const NOW = 1_700_000_000_000;

test('parseRange defaults to the last 24 hours', () => {
  assert.deepStrictEqual(parseRange(params(''), NOW), { start: NOW - 86_400_000, end: NOW });
});

test('parseRange reads explicit timestamps', () => {
  assert.deepStrictEqual(parseRange(params('start=1000&end=2000'), NOW), { start: 1000, end: 2000 });
});

test('parseRange rejects non-numeric, negative and reversed ranges', () => {
  for (const query of ['start=abc', 'end=1e3', 'start=-5', 'start=3000&end=2000']) {
    assert.ok(parseRange(params(query), NOW).error, query);
  }
});

test('parseBucket uses the default unless a whole number is given', () => {
  assert.deepStrictEqual(parseBucket(params(''), 60000), { bucket: 60000 });
  assert.deepStrictEqual(parseBucket(params('bucket=0'), 60000), { bucket: 0 });
  assert.ok(parseBucket(params('bucket=1.5'), 60000).error);
});

test('parseLimit falls back, clamps to max and rejects bad values', () => {
  const opts = { fallback: 10, max: 500 };
  assert.deepStrictEqual(parseLimit(params(''), opts), { limit: 10 });
  assert.deepStrictEqual(parseLimit(params('limit=25'), opts), { limit: 25 });
  assert.deepStrictEqual(parseLimit(params('limit=100000'), opts), { limit: 500 });
  for (const query of ['limit=0', 'limit=-1', 'limit=abc', 'limit=2.5']) {
    assert.ok(parseLimit(params(query), opts).error, query);
  }
});
