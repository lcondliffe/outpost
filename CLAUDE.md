# CLAUDE.md — Outpost

Self-hosted home network monitor: a Next.js 15 app (App Router, React 19,
TypeScript, Tailwind, Chart.js) served by a plain Node `http` server
(`server.js`) that also runs the monitoring scheduler. Monitors, storage and
config are CommonJS JavaScript in `src/`; data is SQLite (better-sqlite3, WAL)
in `OUTPOST_DATA_DIR`. README.md documents the features, env vars and API.

## Commands

```bash
npm ci
npm run dev       # node server.js: pages, API and scheduler on one port (3000)
npm run lint      # eslint . (covers src/, server.js and test/, not just app/)
npm test          # node --test 'test/**/*.test.js'
npm run build     # next build (also type-checks)
```

CI (`.github/workflows/ci.yml`) runs lint and tests, `npm audit` on runtime
dependencies, Gitleaks, then builds the amd64 image, scans it with Trivy and
smoke-tests it, and builds arm64 on a native arm runner (not QEMU, where npm
hung). On `main` a publish job joins both into one tagged manifest list on
ghcr.io; production is pinned by image digest elsewhere, so merging does not
deploy.

## Two copies of `src/` in one process

`server.js` loads `src/` with plain `require`, and Next.js bundles its own copy
of the same modules into each API route. Module-level state is therefore not
shared between the scheduler and the routes. State that both sides must see
lives on `globalThis` (`__outpostSchedulerState`, `__outpostConfigCache`,
`__outpostOutageState`, `__outpostAlertState`, `__outpostSpeedtestState`,
`__outpostDegradationState`). Follow that pattern
for any new shared state, and read config fresh (`loadConfig()`) where a route
may have changed it.

## Config

`src/config.js` holds `DEFAULT_CONFIG`, `CONSTRAINTS`, `validateConfig` and the
`ENV_OVERRIDES` table. Env overrides are applied on every load and never
persisted: `updateConfig` merges into the file config and drops values equal to
an active override. Validation runs on save only, so loading tolerates a
hand-edited file. New numeric settings go through `checkInt` (or an explicit
number check) and need a range in `CONSTRAINTS`.

## Tests

`node:test` + `node:assert`, no extra dependencies. Start each test file with
`require('./setup')`: it points `OUTPOST_DATA_DIR` at a temp dir that is
removed on exit. Set any env vars a test needs before requiring `src/config`,
because the data dir is read at require time. Each file runs in its own
process, so singletons are fresh per file. API route handlers (TypeScript) have
no tests; keep parsing and logic in `src/` where it can be tested.

## Conventions

- API routes are `app/api/<resource>/route.ts`. Query parsing uses
  `src/api-params.js`; bad input returns 400 with `{ error }`.
- Timestamps are unix milliseconds throughout.
- Pages are `'use client'` and call the typed client in `lib/api.ts`.
- Comments explain why, not what.

## Docker

`Dockerfile` stages: `base` (Node 22 alpine + build tools), `deps` (`npm ci`),
`prod-deps` (`npm ci --omit=dev`), `builder` (`next build`), `runner`
(non-root `outpost` user, `/data`, iputils, Ookla CLI pinned by sha256 per
architecture, Python `speedtest-cli` fallback). Ping needs the `NET_RAW`
capability. The healthcheck and `server.js` use `OUTPOST_PORT`, then `PORT`,
then 3000.
