const fs = require('fs');
const net = require('net');
const path = require('path');
const { DEFAULT_POLICY, POLICY_RANGES } = require('./monitors/degradation');

const DATA_DIR = process.env.OUTPOST_DATA_DIR || './data';
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');

const DEFAULT_CONFIG = {
  monitors: {
    ping: {
      enabled: true,
      intervalSeconds: 60,
      targets: [
        { host: '8.8.8.8', name: 'Google DNS' },
        { host: '1.1.1.1', name: 'Cloudflare DNS' },
      ],
      timeout: 5000,
      packetCount: 3,
    },
    speedtest: {
      enabled: true,
      intervalHours: 1,
      serverId: null,
    },
    dns: {
      enabled: true,
      intervalSeconds: 300,
      servers: [
        { address: '8.8.8.8', name: 'Google' },
        { address: '1.1.1.1', name: 'Cloudflare' },
      ],
      testDomains: ['google.com', 'cloudflare.com'],
      timeout: 5000,
    },
    // Off by default: writes your public IP to disk.
    wanIp: {
      enabled: false,
      intervalSeconds: 300,
    },
  },
  outageDetection: {
    pingFailuresForOutage: 3,
    pingSuccessesForRecovery: 2,
  },
  // Partial WAN degradation from stored ping packet counts (AGT-422). Read-only
  // over existing ping checks: no extra probes. Defaults match the homelab
  // HomeWANPacketLoss rule: over 5% loss over 30 minutes on 2 targets.
  degradation: { ...DEFAULT_POLICY },
  retention: {
    days: 90,
  },
  alerts: {
    webhookUrl: '',
    ntfyUrl: '',
    cooldownMinutes: 30,
    speedtestFloorMbps: 0,
    speedtestConsecutive: 3,
    latencyThresholdMs: 0,
    packetLossThresholdPercent: 0,
    degradedChecks: 5,
  },
  // Contracted ISP speed (AGT-420). 0 = unset, which turns the feature off.
  contract: {
    downloadMbps: 0,
    uploadMbps: 0,
    thresholdPercent: 70,
  },
  server: {
    port: 3000,
  },
};

// Unset or empty means "no override"; any other value but 'true' turns it off.
const parseBool = (v) => (v === undefined || v === '' ? NaN : v === 'true');

// Env vars always win over config.json (applied on every load, never persisted).
// Integer unless a parser is given.
const ENV_OVERRIDES = [
  ['OUTPOST_WAN_IP_ENABLED', ['monitors', 'wanIp', 'enabled'], parseBool],
  ['OUTPOST_WAN_IP_INTERVAL', ['monitors', 'wanIp', 'intervalSeconds']],
  ['OUTPOST_PING_INTERVAL', ['monitors', 'ping', 'intervalSeconds']],
  ['OUTPOST_SPEEDTEST_INTERVAL', ['monitors', 'speedtest', 'intervalHours']],
  ['OUTPOST_DNS_INTERVAL', ['monitors', 'dns', 'intervalSeconds']],
  ['OUTPOST_RETENTION_DAYS', ['retention', 'days']],
  ['OUTPOST_PORT', ['server', 'port']],
  ['OUTPOST_DEGRADATION_WINDOW_MINUTES', ['degradation', 'windowMinutes']],
  ['OUTPOST_DEGRADATION_LOSS_PERCENT', ['degradation', 'lossThresholdPercent'], parseFloat],
  ['OUTPOST_DEGRADATION_MIN_TARGETS', ['degradation', 'minTargets']],
];

function activeEnvOverrides() {
  const active = [];
  for (const [name, keys, parse = (v) => parseInt(v, 10)] of ENV_OVERRIDES) {
    const val = parse(process.env[name]);
    if (!Number.isNaN(val)) active.push([keys, val]);
  }
  return active;
}

function applyEnvOverrides(config) {
  let result = config;
  for (const [keys, val] of activeEnvOverrides()) {
    result = deepMerge(result, keys.reduceRight((acc, key) => ({ [key]: acc }), val));
  }
  return result;
}

// The settings page sends back the whole config it was given, env overrides
// included. Dropping those values keeps them out of config.json, so removing
// the env var later restores the saved setting.
function withoutEnvOverrides(partialConfig) {
  const result = structuredClone(partialConfig);
  for (const [keys, val] of activeEnvOverrides()) {
    const parent = keys.slice(0, -1).reduce((obj, key) => obj?.[key], result);
    const leaf = keys[keys.length - 1];
    if (parent && parent[leaf] === val) delete parent[leaf];
  }
  return result;
}

// Configuration constraints
const CONSTRAINTS = {
  ping: {
    intervalSeconds: { min: 30, max: 900 },
    maxTargets: 10,
    packetCount: { min: 1, max: 10 },
    timeout: { min: 1000, max: 30000 },
  },
  speedtest: {
    intervalHours: { min: 1, max: 24 },
  },
  dns: {
    intervalSeconds: { min: 60, max: 1800 },
    maxServers: 5,
    maxTestDomains: 10,
    timeout: { min: 1000, max: 30000 },
  },
  outageDetection: {
    pingFailuresForOutage: { min: 1, max: 20 },
    pingSuccessesForRecovery: { min: 1, max: 20 },
  },
  retention: {
    days: { min: 7, max: 365 },
  },
  // Same bounds normalizePolicy() falls back on (src/monitors/degradation.js).
  degradation: Object.fromEntries(
    Object.entries(POLICY_RANGES).map(([key, { min, max }]) => [key, { min, max }])
  ),
  contract: {
    mbps: { min: 0, max: 100000 },
    thresholdPercent: { min: 1, max: 100 },
  },
  alerts: {
    cooldownMinutes: { min: 1, max: 1440 },
    speedtestConsecutive: { min: 1, max: 20 },
    degradedChecks: { min: 1, max: 60 },
  },
};

// Webhook URLs carry their secret in the URL itself, so they are never
// returned in full from the API. The UI round-trips this placeholder for
// "unchanged".
const SECRET_FIELDS = ['webhookUrl', 'ntfyUrl'];
const SECRET_MASK = '********';

function redactConfig(config) {
  const alerts = { ...config.alerts };
  for (const key of SECRET_FIELDS) {
    if (alerts[key]) alerts[key] = SECRET_MASK;
  }
  return { ...config, alerts };
}

// RFC 1123 hostname (labels of letters/digits/hyphens, no leading/trailing hyphen)
const HOSTNAME_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;

function isHostOrIp(value) {
  return typeof value === 'string' && (net.isIP(value) !== 0 || HOSTNAME_RE.test(value));
}

function checkBool(errors, val, label) {
  if (val !== undefined && typeof val !== 'boolean') {
    errors.push(`${label} must be true or false`);
  }
}

function checkInt(errors, val, range, label) {
  if (val === undefined) return;
  if (!Number.isInteger(val) || val < range.min || val > range.max) {
    errors.push(`${label} must be an integer between ${range.min} and ${range.max}`);
  }
}

function validateConfig(config) {
  const errors = [];
  const ping = config.monitors?.ping;
  const dns = config.monitors?.dns;
  const speedtest = config.monitors?.speedtest;

  for (const name of ['ping', 'speedtest', 'dns', 'wanIp']) {
    checkBool(errors, config.monitors?.[name]?.enabled, `Monitor ${name} enabled`);
  }
  checkInt(errors, ping?.intervalSeconds, CONSTRAINTS.ping.intervalSeconds, 'Ping interval (seconds)');
  if (ping?.targets?.length > CONSTRAINTS.ping.maxTargets) {
    errors.push(`Maximum ${CONSTRAINTS.ping.maxTargets} ping targets allowed`);
  }
  checkInt(errors, ping?.packetCount, CONSTRAINTS.ping.packetCount, 'Ping packet count');
  checkInt(errors, speedtest?.intervalHours, CONSTRAINTS.speedtest.intervalHours, 'Speedtest interval (hours)');
  checkInt(errors, dns?.intervalSeconds, CONSTRAINTS.dns.intervalSeconds, 'DNS interval (seconds)');
  if (dns?.servers?.length > CONSTRAINTS.dns.maxServers) {
    errors.push(`Maximum ${CONSTRAINTS.dns.maxServers} DNS servers allowed`);
  }
  checkInt(errors, config.retention?.days, CONSTRAINTS.retention.days, 'Retention (days)');
  checkInt(errors, ping?.timeout, CONSTRAINTS.ping.timeout, 'Ping timeout (ms)');
  checkInt(errors, dns?.timeout, CONSTRAINTS.dns.timeout, 'DNS timeout (ms)');
  checkInt(errors, config.outageDetection?.pingFailuresForOutage,
    CONSTRAINTS.outageDetection.pingFailuresForOutage, 'Ping failures for outage');
  checkInt(errors, config.outageDetection?.pingSuccessesForRecovery,
    CONSTRAINTS.outageDetection.pingSuccessesForRecovery, 'Ping successes for recovery');

  for (const t of ping?.targets || []) {
    if (!isHostOrIp(t?.host)) errors.push(`Invalid ping target "${t?.host}": must be a hostname or IP`);
  }
  for (const s of dns?.servers || []) {
    if (net.isIP(s?.address) === 0) errors.push(`Invalid DNS server "${s?.address}": must be an IP address`);
  }
  if (dns?.testDomains !== undefined) {
    if (!Array.isArray(dns.testDomains) || dns.testDomains.length === 0) {
      errors.push('At least one DNS test domain is required');
    } else if (dns.testDomains.length > CONSTRAINTS.dns.maxTestDomains) {
      errors.push(`Maximum ${CONSTRAINTS.dns.maxTestDomains} DNS test domains allowed`);
    }
    for (const d of Array.isArray(dns.testDomains) ? dns.testDomains : []) {
      if (typeof d !== 'string' || net.isIP(d) !== 0 || !HOSTNAME_RE.test(d)) {
        errors.push(`Invalid DNS test domain "${d}"`);
      }
    }
  }
  if (speedtest?.serverId != null && !/^\d{1,10}$/.test(String(speedtest.serverId))) {
    errors.push('Speedtest server ID must be numeric');
  }

  const deg = config.degradation;
  const degRanges = CONSTRAINTS.degradation;
  checkInt(errors, deg?.windowMinutes, degRanges.windowMinutes, 'Degradation window (minutes)');
  checkInt(errors, deg?.minTargets, degRanges.minTargets, 'Degradation minimum targets');
  checkInt(errors, deg?.staleAfterIntervals, degRanges.staleAfterIntervals, 'Degradation stale-after intervals');
  for (const [key, label] of [['lossThresholdPercent', 'loss threshold (%)'], ['minCoverage', 'minimum coverage']]) {
    const val = deg?.[key];
    const range = degRanges[key];
    if (val !== undefined && !(typeof val === 'number' && val >= range.min && val <= range.max)) {
      errors.push(`Degradation ${label} must be a number between ${range.min} and ${range.max}`);
    }
  }
  const recovery = deg?.recoveryLossThresholdPercent;
  if (recovery !== undefined && recovery !== null) {
    const ceiling = typeof deg.lossThresholdPercent === 'number' ? deg.lossThresholdPercent : 100;
    if (!(typeof recovery === 'number' && recovery >= 0 && recovery <= ceiling)) {
      errors.push('Degradation recovery loss threshold (%) must be null or a number from 0 to the loss threshold');
    }
  }

  for (const key of SECRET_FIELDS) {
    const val = config.alerts?.[key];
    if (val && !/^https?:\/\/\S+$/.test(val)) {
      errors.push(`Alert ${key} must be an http(s) URL`);
    }
  }

  for (const [key, range] of Object.entries(CONSTRAINTS.alerts)) {
    checkInt(errors, config.alerts?.[key], range, `Alert ${key}`);
  }

  for (const key of ['speedtestFloorMbps', 'latencyThresholdMs', 'packetLossThresholdPercent']) {
    const val = config.alerts?.[key];
    if (val !== undefined && !(typeof val === 'number' && val >= 0)) {
      errors.push(`Alert ${key} must be 0 (off) or a positive number`);
    }
  }

  for (const key of ['downloadMbps', 'uploadMbps']) {
    const val = config.contract?.[key];
    const r = CONSTRAINTS.contract.mbps;
    if (val !== undefined && !(typeof val === 'number' && val >= r.min && val <= r.max)) {
      errors.push(`Contract ${key} must be 0 (off) or a number up to ${r.max}`);
    }
  }
  const pct = config.contract?.thresholdPercent;
  const pr = CONSTRAINTS.contract.thresholdPercent;
  if (pct !== undefined && !(typeof pct === 'number' && pct >= pr.min && pct <= pr.max)) {
    errors.push(`Contract thresholdPercent must be between ${pr.min} and ${pr.max}`);
  }

  return errors;
}

function deepMerge(target, source) {
  const result = { ...target };
  for (const key of Object.keys(source)) {
    if (source[key] !== null && typeof source[key] === 'object' && !Array.isArray(source[key])) {
      result[key] = deepMerge(target[key] || {}, source[key]);
    } else {
      result[key] = source[key];
    }
  }
  return result;
}

// Persisted config (defaults + config.json), without env overrides.
function loadFileConfig() {
  // Ensure data directory exists
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  // Load config from file if exists
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      const fileConfig = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      return deepMerge(DEFAULT_CONFIG, fileConfig);
    } catch (err) {
      console.error('Error reading config file, using defaults:', err.message);
      return { ...DEFAULT_CONFIG };
    }
  }

  // Save default config
  saveConfig(DEFAULT_CONFIG);
  return { ...DEFAULT_CONFIG };
}

function loadConfig() {
  return applyEnvOverrides(loadFileConfig());
}

function saveConfig(config) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
}

function updateConfig(partialConfig) {
  // Persisted config only: env overrides are applied on load, never saved (AGT-409).
  const currentConfig = loadFileConfig();
  // A masked secret coming back from the UI means "keep the current value".
  if (partialConfig.alerts) {
    partialConfig = { ...partialConfig, alerts: { ...partialConfig.alerts } };
    for (const key of SECRET_FIELDS) {
      if (partialConfig.alerts[key] === SECRET_MASK) delete partialConfig.alerts[key];
    }
  }
  const newConfig = deepMerge(currentConfig, withoutEnvOverrides(partialConfig));

  const errors = validateConfig(newConfig);
  if (errors.length > 0) {
    throw new Error(`Invalid configuration: ${errors.join(', ')}`);
  }

  saveConfig(newConfig);
  return applyEnvOverrides(newConfig);
}

function resetConfig() {
  saveConfig(DEFAULT_CONFIG);
  return applyEnvOverrides(DEFAULT_CONFIG);
}

// On globalThis so a reload from an API route's bundled copy also reaches the
// copy server.js loaded; otherwise that copy keeps serving the boot-time config (AGT-726).
const cache = globalThis.__outpostConfigCache ??= { instance: null };

function getConfig() {
  if (!cache.instance) {
    cache.instance = loadConfig();
  }
  return cache.instance;
}

function reloadConfig() {
  cache.instance = loadConfig();
  return cache.instance;
}

module.exports = {
  loadConfig,
  getConfig,
  reloadConfig,
  updateConfig,
  resetConfig,
  validateConfig,
  redactConfig,
  DEFAULT_CONFIG,
  CONSTRAINTS,
};
