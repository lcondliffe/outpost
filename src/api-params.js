// Query parsing shared by the API routes. Each parser returns its values or
// { error } so the route can answer 400 instead of passing bad input to SQLite.

const DAY_MS = 24 * 60 * 60 * 1000;
const DIGITS = /^\d+$/;

function parseRange(searchParams, now = Date.now()) {
  const startParam = searchParams.get('start');
  const endParam = searchParams.get('end');
  if ((startParam && !DIGITS.test(startParam)) || (endParam && !DIGITS.test(endParam))) {
    return { error: 'start and end must be unix millisecond timestamps' };
  }
  const start = startParam ? parseInt(startParam, 10) : now - DAY_MS;
  const end = endParam ? parseInt(endParam, 10) : now;
  if (start > end) return { error: 'start must not be after end' };
  return { start, end };
}

// Explicit ?bucket=<ms> (0 = raw) overrides the range-based default.
function parseBucket(searchParams, defaultBucket) {
  const param = searchParams.get('bucket');
  if (param === null || param === '') return { bucket: defaultBucket };
  if (!DIGITS.test(param)) return { error: 'bucket must be a whole number of milliseconds' };
  return { bucket: parseInt(param, 10) };
}

// SQLite treats a negative LIMIT as "no limit", so the upper bound is enforced here.
function parseLimit(searchParams, { fallback, max }) {
  const param = searchParams.get('limit');
  if (param === null || param === '') return { limit: fallback };
  if (!DIGITS.test(param) || parseInt(param, 10) < 1) {
    return { error: 'limit must be a positive whole number' };
  }
  return { limit: Math.min(parseInt(param, 10), max) };
}

module.exports = { parseRange, parseBucket, parseLimit };
