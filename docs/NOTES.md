## Commit 1 — TS → JS (ESM)
- Decision: stripped types with `ts.transpileModule` (ES2022/ESNext, `jsx: Preserve`, comments kept) and switched Docker/scripts to `node`.
- Assumption: kept `tsx` in dependencies to avoid lockfile churn.
- Mistake/Fix: `ts.JsxEmit.None` emitted a harmless diagnostic on `.ts` files; output remained valid and all 36/36 tests passed.

## Commit 2 — Module stubs & registry
- Decision: kept `control/` and `socket/` untouched; added `backend/src/modules/registry.js` and 6 no-op `register(deps)` stubs wired once in `app.js`.
- Verified: 37/37 tests (incl. `registry.test.js`) and `/api/health`.

## Database foundation
- Decision: added `postgres:16-alpine` (volume + healthcheck), Drizzle M1 tables + append-only `incident_events` (counter bump on `incidents.latest_event_number`, immutability trigger).
- Mistake/Fix: `drizzle-kit` hoisted to root couldn't resolve `drizzle-orm` in `backend/node_modules`; maintained `0000_init.sql` + `_journal.json` directly for `migrator`.
- Mistake/Fix: single quotes in Windows `cmd.exe` broke `vitest --exclude`; removed quotes in `backend/package.json`.

## M1 — Minimal incident/invite/roster/close flow
- Decision: built `backend/src/modules/incidents/` (policy/repo/service/router/socket), Zod validation, dedicated `/incidents` Socket.IO namespace, and frontend `/operator` + `/join/:token` routes.
- Assumption: operator auth uses `x-operator-key` (`OPERATOR_KEY`, default `operator-secret`) for minimal local setup; join idempotency locks `incidents` `FOR UPDATE` + `requestId` dedup in `incident_events`.
- Mistake/Fix: removed dead `getInvitationInfo` stub in `service.js` before committing.
- Known limitation: legacy `/` socket and `/api/control/*` remain unauthenticated to keep the existing Cockpit unchanged.
