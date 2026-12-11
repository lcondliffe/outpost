// Point config + SQLite at a throwaway dir. src/ reads OUTPOST_DATA_DIR at
// require time, so require this first. node --test runs each file in its own
// process, so every test file gets a fresh DB and fresh singletons.
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'outpost-test-'));
process.env.OUTPOST_DATA_DIR = dataDir;
process.on('exit', () => fs.rmSync(dataDir, { recursive: true, force: true }));

const configPath = path.join(dataDir, 'config.json');

// Seeds config.json as an existing install would have it. Call it, and set
// any env overrides, before requiring src/config.
function writeConfig(config) {
  fs.writeFileSync(configPath, JSON.stringify(config));
}

function readSavedConfig() {
  return JSON.parse(fs.readFileSync(configPath, 'utf8'));
}

module.exports = { dataDir, configPath, writeConfig, readSavedConfig };
