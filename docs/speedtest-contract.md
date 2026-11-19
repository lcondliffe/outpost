# Contracted speed (AGT-420)

Config (`config.json` / Settings page), off unless a Mbps value is above 0:

```json
"contract": { "downloadMbps": 0, "uploadMbps": 0, "thresholdPercent": 70 }
```

A direction is judged only when its contracted Mbps is > 0. A result is below
threshold when its speed is strictly less than `contracted * thresholdPercent / 100`
(exactly at threshold is fine). Failed tests, and a direction with no measurement
(e.g. upload-only failure), are not judged.

## Interface for alerting (`src/contract.js`, pure, CommonJS)

```js
const { getContract, evaluateResult, summarizeRange } = require('./contract');
const contract = getContract(getConfig());        // { downloadMbps, uploadMbps, thresholdPercent, enabled }
evaluateResult(row, contract);                    // { evaluated, below, downloadBelow, uploadBelow }
summarizeRange(rows, contract);                   // { enabled, total, below, text }
monthlySummary(rows, contract, 2026, 11);         // per direction: worstMbps, medianMbps, percentBelow (UTC month)
```

`row` is a speedtest DB row (`success`, `download_mbps`, `upload_mbps`). Note the
existing alert hook receives camelCase (`downloadMbps`); map to the row shape before calling.
The existing `alerts.speedtestFloorMbps` (absolute floor) is unchanged.
