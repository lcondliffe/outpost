// Optional shared-token authentication (AGT-418).
//
// Pure logic with no Node-only imports, so it runs both in the Next.js edge
// middleware and under node:test. OFF unless OUTPOST_AUTH_TOKEN is non-empty.
//
//   OUTPOST_AUTH_TOKEN  shared secret. Empty/unset/whitespace => auth OFF.
//   OUTPOST_AUTH_MODE   "writes" (default once enabled): reads stay open,
//                       state-changing requests need the token.
//                       "all": every request needs the token.
//
// Clients send the token as `Authorization: Bearer <token>`, or HTTP Basic
// with the token as the password (any username) so browsers can prompt.

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
// Unauthenticated liveness probe (Docker healthcheck / reverse proxy), even in "all" mode.
const PUBLIC_PATHS = new Set(['/api/health']);

function getAuthConfig(env = process.env) {
  const token = typeof env.OUTPOST_AUTH_TOKEN === 'string' ? env.OUTPOST_AUTH_TOKEN.trim() : '';
  const rawMode = typeof env.OUTPOST_AUTH_MODE === 'string' ? env.OUTPOST_AUTH_MODE.trim().toLowerCase() : '';
  // Unknown values fall back to the safer-than-open default rather than disabling anything.
  const mode = rawMode === 'all' ? 'all' : 'writes';
  return { enabled: token.length > 0, token, mode };
}

// Constant-time string comparison: always walks the longer length, folds the
// length difference into the result, and never short-circuits.
function safeEqual(a, b) {
  const x = String(a);
  const y = String(b);
  const len = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < len; i++) {
    diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function decodeBase64(s) {
  try {
    const bin = atob(s);
    // Basic credentials are UTF-8; atob yields a binary string.
    return decodeURIComponent(
      Array.from(bin, (c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join('')
    );
  } catch {
    return null;
  }
}

function extractCredential(header) {
  if (typeof header !== 'string') return '';
  const m = /^\s*(Bearer|Basic)\s+(\S+)\s*$/i.exec(header);
  if (!m) return '';
  if (m[1].toLowerCase() === 'bearer') return m[2];
  const decoded = decodeBase64(m[2]);
  if (decoded === null) return '';
  const idx = decoded.indexOf(':');
  return idx === -1 ? '' : decoded.slice(idx + 1);
}

function isAuthorized(authorizationHeader, token) {
  if (!token) return false; // never "accept anything"
  const supplied = extractCredential(authorizationHeader);
  if (!supplied) return false;
  return safeEqual(supplied, token);
}

// Returns { allow: true } or { allow: false }. Callers answer 401 with no detail.
function checkRequest({ method, pathname, authorization }, env = process.env) {
  const cfg = getAuthConfig(env);
  if (!cfg.enabled) return { allow: true };
  if (PUBLIC_PATHS.has(pathname)) return { allow: true };
  const isRead = SAFE_METHODS.has(String(method).toUpperCase());
  if (cfg.mode === 'writes' && isRead) return { allow: true };
  return { allow: isAuthorized(authorization, cfg.token) };
}

module.exports = { getAuthConfig, safeEqual, extractCredential, isAuthorized, checkRequest };
