const { writeConfig, readSavedConfig } = require('./setup');
const { test } = require('node:test');
const assert = require('node:assert');

writeConfig({ alerts: { webhookUrl: 'https://hook.example/secret', cooldownMinutes: 30 } });
const { updateConfig, redactConfig } = require('../src/config');

// AGT-416: a masked secret coming back from the settings page means "keep current".
test('saving alerts keeps a masked secret', () => {
  const result = updateConfig({ alerts: { webhookUrl: '********', cooldownMinutes: 10 } });

  const saved = readSavedConfig();
  assert.strictEqual(saved.alerts.webhookUrl, 'https://hook.example/secret', 'masked secret keeps stored value');
  assert.strictEqual(saved.alerts.cooldownMinutes, 10);
  assert.strictEqual(redactConfig(result).alerts.webhookUrl, '********');
});
