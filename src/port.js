// OUTPOST_PORT is the documented setting; PORT stays as a fallback (AGT-729).
// The Dockerfile healthcheck uses the same precedence.
function resolvePort(env = process.env) {
  return parseInt(env.OUTPOST_PORT || env.PORT || '3000', 10);
}

module.exports = { resolvePort };
