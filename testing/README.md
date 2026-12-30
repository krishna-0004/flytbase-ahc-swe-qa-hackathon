# Independent Black-Box QA (`testing/`)

Playwright tests driving the running app at `http://localhost:4010` without reading or importing product source code.

## Scenarios
- **L1 (`tests/l1.spec.js`)**: double-click Join = one participant; phone viewport (`390x844`) can tap Acknowledge without horizontal overflow.
- **L2 (`tests/l2.spec.js`)**: `video-freeze` fault stops `Live` within 8s and recovers after fault clear (`inconclusive`/skipped if headless Chromium never receives WebRTC frames).
- **L3 (`tests/l3.spec.js`)**: offline guest receives missed instruction **once** on reconnect; closing incident ends guest access.

## Commands
```bash
npm --prefix testing test
npm --prefix testing run test:l1
npm --prefix testing run test:l2
npm --prefix testing run test:l3
```

Evidence on failure (screenshots & traces) is saved under `testing/results/`. Faults are cleared after every test via `DELETE http://localhost:4000/api/control/fault`.
