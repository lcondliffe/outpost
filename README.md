# Outpost

A self-hosted home network health monitor. One container pings a set of
targets, runs scheduled speedtests, checks DNS resolution, records outages and
shows it all on a web dashboard, with data in a single SQLite file.

## Features

- **Latency**: ICMP ping to configurable targets, with packet loss per check
- **Speed**: scheduled and manual speedtests (Ookla CLI, live progress), with an optional contracted speed to compare against
- **DNS**: resolution time and failures per server and test domain
- **Outages**: detected from consecutive ping failures or all DNS queries failing, with start, end and duration
- **WAN degradation**: windowed packet-loss state (healthy, degraded, outage, insufficient) from the stored pings
- **Alerts**: webhook (Discord/Slack compatible) and ntfy notifications for outages, slow speedtests and degraded pings
- **WAN IP tracking** (opt-in): records public IP changes
- **Export**: CSV or JSON for any table and time range
- **Prometheus**: `/api/metrics`
- **Retention**: old data deleted daily (default 90 days)

![Outpost Dashboard](docs/dashboard.png)

## Quick start

```bash
docker compose up -d
docker compose logs -f outpost
```

The dashboard is at `http://localhost:3000`. `docker-compose.yml` builds the
image, maps port 3000, keeps data in the `outpost_data` volume and adds the
`NET_RAW` capability that ICMP ping needs.

The compose file uses bridge networking, which may slightly affect latency
measurements. To use the host network instead:

```bash
docker build -t outpost .
docker run -d --name outpost --network host --cap-add NET_RAW \
  -v outpost_data:/data -e OUTPOST_PORT=3000 outpost
```

Compose prefixes its volume with the project name (for example
`outpost_outpost_data`). To keep the data when switching from Compose, find the
volume with `docker volume ls` and mount that one at `/data` instead.

## Configuration

Settings live in `/data/config.json`, created with defaults on first start and
edited from the Settings page or the API. Environment variables override the
file on every load and are never written to it.

### Environment variables

| Variable | Default | Description |
|---|---|---|
| `OUTPOST_PORT` | `3000` | Server port. `PORT` is used only if this is unset or empty |
| `OUTPOST_DATA_DIR` | `/data` in the image, `./data` otherwise | SQLite database and `config.json` |
| `OUTPOST_PING_INTERVAL` | `60` | Ping interval, seconds (30–900) |
| `OUTPOST_SPEEDTEST_INTERVAL` | `1` | Speedtest interval, hours (1–24) |
| `OUTPOST_DNS_INTERVAL` | `300` | DNS check interval, seconds (60–1800) |
| `OUTPOST_RETENTION_DAYS` | `90` | Data retention, days (7–365) |
| `OUTPOST_WAN_IP_ENABLED` | unset (off) | `true` turns on public IP tracking, which writes your IP to disk |
| `OUTPOST_WAN_IP_INTERVAL` | `300` | Public IP check interval, seconds |
| `OUTPOST_DEGRADATION_WINDOW_MINUTES` | `30` | WAN degradation window, minutes (5–240) |
| `OUTPOST_DEGRADATION_LOSS_PERCENT` | `5` | Window loss a target must exceed to count as degraded (decimals allowed) |
| `OUTPOST_DEGRADATION_MIN_TARGETS` | `2` | Covered targets that must each exceed the loss threshold (1–10) |
| `OUTPOST_AUTH_TOKEN` | unset (off) | Shared secret that turns on authentication. See [Authentication](#authentication) |
| `OUTPOST_AUTH_MODE` | `writes` | `writes` or `all` |

### Settings

The Settings page covers ping (targets, interval, packet count, timeout),
speedtest (interval, server), DNS (interval, test domains, timeout), contracted
speed, outage detection thresholds, alerts and retention. Changes take effect
without a restart. The DNS server list and WAN IP tracking are only set in
`config.json` or by env var. Defaults are `DEFAULT_CONFIG` in
[`src/config.js`](src/config.js); values saved through the API are validated
against the ranges there.

### Alerts

Set `alerts.webhookUrl` and/or `alerts.ntfyUrl` in Settings. Outpost sends:

- outage started and outage resolved
- slow speedtests: `speedtestConsecutive` results in a row below `speedtestFloorMbps`
- degraded connection: `degradedChecks` pings in a row over `latencyThresholdMs` or `packetLossThresholdPercent`

A threshold of 0 turns that alert off. Repeats are held back for
`cooldownMinutes`, and alerts that fail to send are queued in memory and
retried. The test button in Settings (`POST /api/alerts/test`) checks delivery
to each sink. Webhook URLs are masked in API responses.

### WAN Degradation

Outpost classifies the connection as `healthy`, `degraded`, `outage` or
`insufficient` from the packet counts of the ping checks it already runs. It
sends no extra traffic. Each check stores packets sent and received, so a
check that got some replies still counts its lost packets.

- **Window loss** per target = (sent − received) / sent, summed over the last
  `windowMinutes`.
- **degraded**: at least `minTargets` covered targets each lost **more than**
  `lossThresholdPercent` (exactly 5.0% is not degraded). Loss on one target
  alone is not WAN degradation.
- **insufficient**: fewer than `minTargets` targets are covered. A target is
  covered when its newest check is no older than `staleAfterIntervals` ping
  intervals and it has at least `minCoverage` of the expected checks in the
  window (30 at a 60 s interval, so 27 at 0.9). Missing or stale data is never
  reported as healthy. Checks stored before packet counts existed (older
  versions) are not counted.
- **outage**: an outage is active. The existing outage detection is unchanged
  and always takes precedence.
- **Startup**: the state is `insufficient` until coverage is reached (about 27
  minutes at the defaults) and is decided from then on. There is no extra
  hold time on top of the window.
- **Recovery**: the state leaves `degraded` when fewer than `minTargets`
  covered targets are over the threshold. Set `recoveryLossThresholdPercent`
  below `lossThresholdPercent` to require loss to fall further before
  recovering. `null` means no extra hysteresis. The rolling window already
  smooths single bad checks. After an outage ends, its lost packets stay in the
  window, so the state can read `degraded` until they age out.

Settings saved through the API are validated. A value from an env override or
a hand-edited `config.json` that is out of range (for example `minTargets: 0`
or a negative threshold) is ignored and its default is used.

The state is advanced once per ping run by the scheduler; reading
`/api/status` or `/api/metrics` never changes it.

The defaults mirror a homelab Prometheus rule: over 5% loss over 30 minutes on
two independent public targets. This status is not alerted on. The existing
`alerts.packetLossThresholdPercent` notification is a separate, per-check rule.

## Authentication

Authentication is **off by default**, so existing LAN deployments keep working. Set `OUTPOST_AUTH_TOKEN` to enable it. An unset, empty or whitespace-only value means off.

- `OUTPOST_AUTH_MODE=writes` (default once enabled): pages and `GET` APIs stay open; every state-changing request (`PATCH /api/config`, `POST /api/config/reset`, `POST /api/speedtest/run`, `POST /api/alerts/test`, any non-GET/HEAD/OPTIONS method) needs the token.
- `OUTPOST_AUTH_MODE=all`: every page and API request needs the token. `GET /api/health` stays open for container health checks.

Send the token as `Authorization: Bearer <token>`, or as the password of HTTP Basic auth (any username), which makes browsers show a login prompt. Failures return a bare `401`. Comparison is constant-time and the token is never logged. Use a long random value, and keep it in an env file or secret rather than in the compose file.

```bash
curl -X POST -H "Authorization: Bearer $OUTPOST_AUTH_TOKEN" http://localhost:3000/api/speedtest/run
```

### Behind a reverse proxy

The token is sent in clear text unless the connection is encrypted, so on anything beyond a trusted LAN terminate TLS in a reverse proxy (Caddy, nginx, Traefik) and only publish the proxy's port. The built-in token is a simple gate, not user management. If you need SSO or per-user access, do that at the proxy (e.g. forward-auth / OAuth2 Proxy / Authelia) and leave `OUTPOST_AUTH_TOKEN` unset, or keep both for defence in depth. The proxy must pass the `Authorization` header through unchanged, and if it does its own basic auth it must not overwrite that header. Outpost binds `0.0.0.0` inside the container, so bind the published port to loopback (`127.0.0.1:3000:3000`) when a proxy on the same host fronts it.

Caddy example:

```
outpost.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

## API

All responses are JSON unless noted. Time-range endpoints take `start` and
`end` as unix milliseconds (default: the last 24 hours) and return 400 for
anything else. `limit` must be a positive whole number and is capped at 500.

| Endpoint | Description |
|---|---|
| `GET /api/ping?start&end&target&bucket` | Ping results, downsampled for long ranges (`bucket=0` for raw rows) |
| `GET /api/ping/latest` | Latest ping per target |
| `GET /api/dns?start&end&server&bucket` | DNS results |
| `GET /api/dns/latest` | Latest DNS result per server |
| `GET /api/speedtest?start&end` | Speedtest results |
| `GET /api/speedtest/latest` | Latest speedtest |
| `GET /api/speedtest/servers` | Nearby speedtest servers |
| `POST /api/speedtest/run` | Start a manual speedtest; returns a job id |
| `GET /api/speedtest/run/:id` | Job status and live progress |
| `GET /api/outages?start&end&status&limit` | Outages overlapping the range; `status=active` or `resolved` |
| `GET /api/outages/recent?limit` | Most recent outages (default 10) |
| `GET /api/stats?period` | Aggregates for `24h`, `7d`, `30d` or `90d` |
| `GET /api/status` | Current outage state and WAN degradation detail |
| `GET /api/wanip?limit` | Whether WAN IP tracking is on, and recent changes (default 50) |
| `GET /api/export?type&format&start&end` | Download `ping`, `dns`, `speedtest` or `outages` as `csv` or `json` |
| `GET /api/config` | Current config (secrets masked) |
| `PATCH /api/config` | Update config; 400 with the validation errors if invalid |
| `POST /api/config/reset` | Reset config to defaults |
| `POST /api/alerts/test` | Send a test alert to every configured sink |
| `GET /api/health` | Liveness, version and commit |
| `GET /api/metrics` | Prometheus text format |

`/api/metrics` includes `outpost_build_info{version,revision}` (the same values
as `/api/health`) and the WAN degradation series:
`outpost_wan_degradation_state{state}` (1 for the current state, 0 for the
others), `outpost_wan_window_loss_ratio`, `outpost_wan_window_covered_targets`,
`outpost_wan_window_seconds`, `outpost_wan_loss_threshold_ratio`, and per ping
target `outpost_ping_window_loss_ratio{target,name}` and
`outpost_ping_window_coverage_ratio{target,name}`. Loss ratios are omitted when
there is no data.

## Data

Everything is in `/data/outpost.db` (SQLite, WAL mode): `ping_results`,
`speedtest_results`, `dns_results`, `outages` and `wan_ip_changes`. Retention
runs daily at 03:00.

Backup and restore:

```bash
docker cp outpost:/data/outpost.db ./backup.db
docker cp ./backup.db outpost:/data/outpost.db && docker compose restart
```

## Development

Requires Node.js 22.

```bash
npm ci
npm run dev     # one process on http://localhost:3000: API, pages and scheduler
npm run lint
npm test
npm run build && npm start
```

Outpost is a Next.js 15 app (App Router, React 19, Tailwind, Chart.js) served
by a small Node `http` server in `server.js`, which also starts the monitoring
scheduler. Monitors, storage and config are plain JavaScript in `src/`.

## Troubleshooting

**Container keeps restarting.** Check `docker compose logs outpost`. Common
causes: the port is in use, the container lacks `NET_RAW` (ping fails), or
`/data` is not writable.

**Speedtest not working.** The image bundles the Ookla `speedtest` CLI, which
streams live progress. If it is missing, the Python `speedtest-cli` is used and
results only appear when the test finishes. Scheduled speedtests run at a
random minute past the hour, because Speedtest.net rate-limits its server list
at :00. Failed runs are retried up to 3 times with backoff, and the failure
reason is stored with each result.

**No data yet.** Ping and DNS run at startup and the first speedtest 30
seconds later. After that, by default, ping runs every 60 seconds, DNS every 5
minutes and speedtest every hour.

## License

MIT License
