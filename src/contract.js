// Contracted-speed calculations (AGT-420). Pure functions, no I/O, so they can
// be used by the backend (alerting), the dashboard and tests alike.
//
// A direction is "enabled" only when its contracted Mbps is a positive number;
// 0 / unset means off (no fake contracted speed).

const DEFAULT_THRESHOLD_PERCENT = 70;

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

// Normalise config.contract into { downloadMbps, uploadMbps, thresholdPercent, enabled }.
function getContract(config) {
  const c = (config && config.contract) || {};
  const downloadMbps = isNum(c.downloadMbps) && c.downloadMbps > 0 ? c.downloadMbps : 0;
  const uploadMbps = isNum(c.uploadMbps) && c.uploadMbps > 0 ? c.uploadMbps : 0;
  const thresholdPercent =
    isNum(c.thresholdPercent) && c.thresholdPercent > 0 && c.thresholdPercent <= 100
      ? c.thresholdPercent
      : DEFAULT_THRESHOLD_PERCENT;
  return { downloadMbps, uploadMbps, thresholdPercent, enabled: downloadMbps > 0 || uploadMbps > 0 };
}

// Minimum acceptable Mbps for a direction, or null when that direction is off.
function thresholdMbps(contract, direction) {
  const base = direction === 'upload' ? contract.uploadMbps : contract.downloadMbps;
  if (!(base > 0)) return null;
  return (base * contract.thresholdPercent) / 100;
}

// True when `mbps` is strictly below the threshold. Exactly at threshold is OK.
// null when it can't be judged (direction off, or no measurement).
function isBelow(mbps, contract, direction) {
  const min = thresholdMbps(contract, direction);
  if (min === null || !isNum(mbps)) return null;
  return mbps < min;
}

// Judge one speedtest row ({ success, download_mbps, upload_mbps }; DB shape).
// Failed tests are not evaluated: an outage is not underperformance.
// An upload-only failure (download ok, upload null) still judges download.
function evaluateResult(result, contract) {
  const none = { evaluated: false, below: false, downloadBelow: null, uploadBelow: null };
  if (!contract || !contract.enabled || !result || !result.success) return none;
  const downloadBelow = isBelow(result.download_mbps, contract, 'download');
  const uploadBelow = isBelow(result.upload_mbps, contract, 'upload');
  if (downloadBelow === null && uploadBelow === null) return none;
  return { evaluated: true, below: downloadBelow === true || uploadBelow === true, downloadBelow, uploadBelow };
}

// "X of Y tests below threshold" for a set of results. Y counts only
// evaluated tests (failed/unjudgeable ones are excluded).
function summarizeRange(results, contract) {
  if (!contract || !contract.enabled) return { enabled: false, total: 0, below: 0, text: null };
  let total = 0;
  let below = 0;
  for (const r of results || []) {
    const e = evaluateResult(r, contract);
    if (!e.evaluated) continue;
    total += 1;
    if (e.below) below += 1;
  }
  const text = total === 0
    ? 'No tests to compare against your contracted speed'
    : `${below} of ${total} test${total === 1 ? '' : 's'} below threshold`;
  return { enabled: true, total, below, text };
}

function median(values) {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Monthly summary for an ISP complaint. Month is a UTC calendar month
// (month is 1-12). Per direction: worst, median, percentBelowContract.
function monthlySummary(results, contract, year, month) {
  const start = Date.UTC(year, month - 1, 1);
  const end = Date.UTC(year, month, 1);
  const inMonth = (results || []).filter((r) => r && r.success && r.timestamp >= start && r.timestamp < end);
  const out = { year, month, enabled: !!(contract && contract.enabled), tests: inMonth.length };
  for (const direction of ['download', 'upload']) {
    const key = `${direction}_mbps`;
    const contracted = direction === 'upload' ? contract?.uploadMbps : contract?.downloadMbps;
    const vals = inMonth.map((r) => r[key]).filter(isNum);
    const min = contract ? thresholdMbps(contract, direction) : null;
    out[direction] = {
      contractedMbps: contracted > 0 ? contracted : null,
      thresholdMbps: min,
      samples: vals.length,
      worstMbps: vals.length ? Math.min(...vals) : null,
      medianMbps: median(vals),
      // Strict "<" threshold, matching isBelow; null when off or no samples.
      percentBelow: min === null || vals.length === 0
        ? null
        : (vals.filter((v) => v < min).length / vals.length) * 100,
    };
  }
  return out;
}

module.exports = {
  DEFAULT_THRESHOLD_PERCENT,
  getContract,
  thresholdMbps,
  isBelow,
  evaluateResult,
  summarizeRange,
  monthlySummary,
};
