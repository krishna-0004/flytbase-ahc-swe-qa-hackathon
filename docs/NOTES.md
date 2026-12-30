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

## M2 / M4 / M6 — Point reports, emergency instructions, recovery & timeline
- Decision: added `0001_m2_m4.sql` (`map_annotations`, `messages`, `message_recipients`, `message_receipts`); reused `/incidents` socket auth via shared `incidentRuntime` handle injected from `app.js`.
- Decision: `communication` marks `delivered_at` immediately for connected guests and on reconnect via `onSocketConnect`; `ack` updates only where `acknowledged_at IS NULL` so duplicate acks emit one event.
- Assumption: guests receive missed instructions once via `GET /api/incidents/:id/recovery` on every socket `connect`, deduplicated by `id` in React state via `upsertById`.
- Verified: `npm test` 37/37, `npm run build -w frontend`, `npm run test:db -w backend` 6/6 (offline delivery, duplicate ack dedup, non-member 401/403, closed-incident write block).

## M3 — Drone picker, video/telemetry freshness, fault checks
- Decision: pure freshness rules in `frontend/src/features/incidents/freshness.js` (5 states: `Live`, `Delayed`, `Stale`, `Disconnected`, `Unavailable`). Video uses `requestVideoFrameCallback` (`>2s` Delayed, `>5s` Stale); telemetry uses `2×T`/`5×T` (`battery` T=1s, `position` T=0.5s).
- Decision: `backend/src/modules/drones/index.js` forwards only `battery`, `global_position`, and `video` to authenticated `/incidents` sockets via `onPublish` hook in `socket/server.js`. Switching drones resets `video.srcObject = null`, calls `load()`, and stops prior WHEP session immediately.
- Limitation: MediaMTX WHEP video streams (`:8889/{droneId}/whep`) are **unprotected** (no per-incident/session auth on media server); anyone who knows the URL can view them.
- Verified: `npm test` 40/40 (incl. 3 freshness tests), `npm run build -w frontend`, and live Docker fault cycle (`video-freeze`, `socket-delay`, `sim-offline` → cleared back to `simulator: connected`, `faults: []`).

## L1 Bug — Stale recovery response overwrote live roster join
- Symptom: L1 run 1 briefly displayed `Roster (2)` then reverted to `Roster (1)` (`Operator` only) while the guest page showed `Joined as Phone Responder` and `Timeline (2)`.
- Cause: **Product bug** in `frontend/src/features/incidents/OperatorPage.jsx` — `loadRecovery()` (`GET /api/incidents/:id/recovery`) fired on socket `connect` and blindly called `setParticipants(data.participants ?? [])`, overwriting a newer live `incident:roster` event that arrived while the HTTP request was still in flight.
- Fix: Added `rosterVersionRef` incremented on every live `incident:roster` event; `loadRecovery()` skips `setParticipants` if `rosterVersionRef.current` changed during the fetch. Added regression test in `testing/tests/l1.spec.js` delaying the initial recovery response by 800ms.
- Verified: L1 + regression passed **40/40** (20/20 each); full Playwright suite ×3 passed **12/12** in headed Chrome.

## M2 — Shared Cesium incident map
- Decision: added `0002_location_history.sql` (`location_history`), `POST /api/incidents/:id/location` & `GET /api/incidents/:id/locations` (recording `map.location_updated` in `incident_events` with matching `sequence`), and included `locations` in `GET /api/incidents/:id/recovery`.
- Decision: built `SharedIncidentMap.jsx` reusing Cesium with `EllipsoidTerrainProvider` (flat terrain), rendering drones (from `/incidents` relay + freshness), point reports, and participant locations with tap-to-inspect popup (`label`, `lat/lng`, `age`) and read-only `window.__mapState()` built from live Cesium entities.
- Decision: added monotonic merge guards (`mergeLocationIfNewer`, `mergeDronePositionIfNewer`) so older data never replaces newer. Denied GPS shows `"location unknown"`.
- Verified: `npm test` 40/40, `npm run test:db -w backend` 6/6, `npm run build -w frontend`, Docker rebuild, and Playwright suite **4/4 passed** (L1, L1 regression, L2, L3 with live Cesium map on both `/operator` and `/join`).

## L5 Bug — Late joiner missed active pinned instructions
- Symptom: Late joiner saw `communication.instruction_sent` in timeline, but no pinned instruction or `Acknowledge` button.
- Cause: `communication` resolved `message_recipients` and `message_receipts` only at send time; participants joining later had no recipient/receipt row.
- Fix: Added `onParticipantJoinedInTx` hook in `incidents/service.js` implemented by `communication/service.js#enrollLateJoinerInTx`, enrolling new guests into existing incident instructions inside the join transaction (`deliveredAt: null`, `acknowledgedAt: null`, `onConflictDoNothing()`, emits `communication.instruction_assigned_late`). Retries skip enrollment; closed incidents remain blocked (`410`).
- Verified: `npm run test:db -w backend` (added late-joiner DB test + retry dedup check).
