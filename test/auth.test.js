require('./setup');
const test = require('node:test');
const assert = require('node:assert');
const { getAuthConfig, safeEqual, checkRequest } = require('../src/auth');

const TOKEN = 'dummy-test-token';
const bearer = (t) => `Bearer ${t}`;
const basic = (user, pass) => 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
const req = (method, pathname, authorization) => ({ method, pathname, authorization });

test('off by default: everything passes through', () => {
  const env = {};
  assert.strictEqual(getAuthConfig(env).enabled, false);
  assert.ok(checkRequest(req('GET', '/', undefined), env).allow);
  assert.ok(checkRequest(req('PATCH', '/api/config', undefined), env).allow);
  assert.ok(checkRequest(req('POST', '/api/speedtest/run', 'Bearer junk'), env).allow);
});

test('empty or whitespace token means OFF, not "accept anything" nor "block all"', () => {
  for (const v of ['', '   ', undefined]) {
    const env = { OUTPOST_AUTH_TOKEN: v, OUTPOST_AUTH_MODE: 'all' };
    assert.strictEqual(getAuthConfig(env).enabled, false);
    assert.ok(checkRequest(req('POST', '/api/config/reset'), env).allow);
  }
});

test('enabled (default mode): reads open, writes gated', () => {
  const env = { OUTPOST_AUTH_TOKEN: TOKEN };
  assert.strictEqual(getAuthConfig(env).mode, 'writes');
  for (const p of ['/', '/api/stats', '/api/config', '/api/export']) {
    assert.ok(checkRequest(req('GET', p), env).allow, p);
  }
  for (const [m, p] of [
    ['PATCH', '/api/config'],
    ['POST', '/api/config/reset'],
    ['POST', '/api/speedtest/run'],
    ['POST', '/api/alerts/test'],
    ['DELETE', '/api/anything'],
  ]) {
    assert.strictEqual(checkRequest(req(m, p), env).allow, false, `${m} ${p} without token`);
    assert.ok(checkRequest(req(m, p, bearer(TOKEN)), env).allow, `${m} ${p} bearer`);
    assert.ok(checkRequest(req(m, p, basic('anyone', TOKEN)), env).allow, `${m} ${p} basic`);
  }
});

test('bad, malformed or partial credentials are rejected', () => {
  const env = { OUTPOST_AUTH_TOKEN: TOKEN };
  const bad = [
    bearer('wrong'),
    bearer(TOKEN + 'x'),
    bearer(TOKEN.slice(0, -1)),
    basic('u', 'wrong'),
    basic('u', ''),
    'Basic !!!notbase64',
    'Basic ' + Buffer.from(TOKEN).toString('base64'), // no colon
    'Bearer',
    'Token ' + TOKEN,
    '',
    undefined,
  ];
  for (const a of bad) {
    assert.strictEqual(checkRequest(req('PATCH', '/api/config', a), env).allow, false, String(a));
  }
});

test('mode=all gates reads and pages too, but /api/health stays open', () => {
  const env = { OUTPOST_AUTH_TOKEN: TOKEN, OUTPOST_AUTH_MODE: 'ALL' };
  assert.strictEqual(checkRequest(req('GET', '/'), env).allow, false);
  assert.strictEqual(checkRequest(req('GET', '/api/stats', bearer('nope')), env).allow, false);
  assert.ok(checkRequest(req('GET', '/api/stats', bearer(TOKEN)), env).allow);
  assert.ok(checkRequest(req('GET', '/api/health'), env).allow);
  assert.strictEqual(checkRequest(req('POST', '/api/health'), env).allow, true); // public path regardless of method
});

test('unknown mode falls back to writes-gated', () => {
  const env = { OUTPOST_AUTH_TOKEN: TOKEN, OUTPOST_AUTH_MODE: 'bogus' };
  assert.strictEqual(getAuthConfig(env).mode, 'writes');
  assert.strictEqual(checkRequest(req('POST', '/api/speedtest/run'), env).allow, false);
});

test('safeEqual', () => {
  assert.ok(safeEqual('abc', 'abc'));
  assert.ok(!safeEqual('abc', 'abd'));
  assert.ok(!safeEqual('abc', 'abcd'));
  assert.ok(!safeEqual('', 'a'));
  assert.ok(safeEqual('', ''));
});
