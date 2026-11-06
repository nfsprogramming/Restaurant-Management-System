# 10 Novelties — Final Verification & Release Matrix

**Date:** 2026-10-04, k6 re-verified 2026-10-05
**Authoritative:** yes — this document supersedes any earlier GO / PRODUCTION
CERTIFIED / 284-284 / 17-17 claim anywhere in `docs/`. Those remain as
dated historical records with correction banners.
**Environment:** PostgreSQL live (`rms-postgres`), deployed Docker stack
(Caddy edge on `:8080`), Chromium/Playwright, k6 v2.2.0, Windows host.

---

## 1. Current evidence (executed 2026-10-04/05, none inherited)

| Gate | Command | Result |
|------|---------|--------|
| Backend type check | `npx tsc --noEmit` | **0 errors** |
| Backend lint | `npx eslint src/ tests/` | **0 errors, 0 warnings** |
| Backend tests (DB live) | `npm test` | **542 passed / 0 failed / 0 skipped** (37 files — +21 release-hardening CORS/config tests) |
| Frontend type check | `npm run typecheck` | **0 errors** |
| Frontend lint | `npm run lint` (oxlint) | **0 errors, 0 warnings** (3 pre-existing warnings fixed this session) |
| Frontend tests | `npm test` | **113 passed / 0 failed** (14 files) |
| Frontend build | `npm run build` (with `VITE_API_BASE_URL=/api/v1`) | **PASS** |
| E2E (deployed stack) | `npm run test:e2e` | **34 passed / 0 failed / 0 skipped** (8 specs, 1.7 min) |
| Load (k6, full 11-min profile, 120 VU peak, 3 runs on the hardened build) | `k6 run deploy/loadtest/load-test.js` | **7/8 thresholds PASS in every run; `business_conflict <5%` FAILS in all three** (7.20% / 8.64% / 20.04%). Passing every run: unexpected_failure 0.00%, server_error 0.00%, p95 http 235/235/865 ms (<2000), order 241/241/1319 ms (<3000), payment 300/300/1121 ms (<5000), dashboard 287/287/990 ms (<2000), 10–11k iterations, 20–21k requests, 0 interrupted. Pre-hardening history for the same gate: 4.00% / 4.90% / 5.36% / 13.34% — the metric counts correctly-rejected CAS races (409 table-claim/kitchen transitions) and swings with free-table count at start; **not** a hardening regression (config/CORS cannot touch CAS paths), but also **not passed** — threshold not relaxed |
| Secrets scan (400 changed/untracked files) | pattern scan | **no live secrets** (only historical marker quoted in a remediation doc) |
| Live endpoint probes | all novelty endpoints on `:8080` | 200 with full payload (see per-novelty rows) |
| Live CORS behavior (release hardening Ph. 12) | `curl` preflight/simple requests vs `:8080` | **8/8** — allowed origins reflected, unexpected origins get no ACAO, preflight allowed/denied correctly, **no credentials header ever** |
| Fail-closed startup (Ph. 4/5) | `docker run` with bad prod config | **7/7 refused, exit 1** — wildcard/empty/`http://` public CORS, placeholder JWT + public origin, bad/missing `DATABASE_URL`, unreachable DB |
| Secrets scan (full working tree + git history) | pattern scan + CI-parity scan | history **clean**; tree found **1 real dev JWT pasted in an untracked doc** → value scrubbed, secret rotated, CI scan allowlist corrected |

Evidence files: `docs/phase-19/evidence/k6-summary-20261004.json`,
`k6-run-output-20261004.txt` (pre-hardening reference); hardening runs
`k6-summary-hardening-20261004.json`, `k6-summary-hardening-seeded-20261005.json`,
`k6-summary-hardening-baseline-20261005.json` (+ matching `k6-run-output-*.txt`).

---

## 2. Per-novelty matrix

| # | Novelty | Status | Backend tests | Frontend / E2E | Live evidence |
|---|---------|--------|---------------|----------------|---------------|
| N1 | Digital Twin floor/kitchen/drawer | **READY** (was CONDITIONAL; both conditions closed by release hardening — production CORS now enforced+live-verified, secrets fail-closed+documented; remaining items are operator deployment actions, same as every other novelty) | in 542 | in 113 / E2E smoke+realtime | live endpoints 200; k6 7/8 gates (see §1 Load row) |
| N2 | Kitchen prediction & workload | **READY** | `kitchen-load` **20** | `kitchenLoad.test` 6 | `/kitchen/load` in suite |
| N3 | Order-flow intelligence | **READY** | `order-flow` **19** | `orderFlow.test` 6, E2E order-flow 3/3 | `/orders/flow` in suite |
| N4 | Smart table allocation | **READY — FINAL** | `table-allocation` **20/20** | E2E **5/5** | `GET /tables/allocation?partySize=4` → 200, constraints/reasons/recommendations (report: `docs/novelty-4/06,07`) |
| N5 | Menu demand intelligence | **READY** | `menu-demand` **21** | E2E menu-intelligence **7/7** | `/menu/demand` in suite |
| N6 | Supply-chain capability declaration | **READY — FINAL** | `supply-intelligence` **11/11** | `SupplyCard` **6/6** (new) | `/menu/supply-intelligence` 200 `BLOCKED_BY_MISSING_DATA` 2-supported/14-withheld/0 inventory queries (report: `docs/novelty-6/03,04`) |
| N7 | Deterministic operations copilot | **FINAL** | `copilot` **21/21** | `CopilotPanel` 5/5, E2E copilot ask ✅ | `/copilot/capabilities` → `readOnly=true`, 10 tools, 10 intents |
| N8 | Offline-first operations | **FINAL** | `sync` **18/18** | `offline.test` 23/23, E2E offline **2/2** (new) | offline badge Live→Offline→Live verified against real stack |
| N9 | Operational pressure index | **READY** (was CONDITIONAL — live-verified today) | `pressure` **44/44** | E2E pressure card renders measured signals | `GET /pressure` 200; unsupported signals reported `unsupported`, not measured |
| N10 | Command Center | **READY** (was CONDITIONAL — live-verified today) | `command-center` **43** + `attention` **19** | E2E command-center **3/3** (new) | `GET /command-center` 200, all 9 sections `AVAILABLE` + data |
| — | Shared operations (metrics, auth, events…) | — | `metrics` 8 + `config`/`cors` **21** (hardening) + remaining core **298** | `tests/*` integration 43, `client.test` 24 | — |
| | **Totals** | | **542/542** | **113/113** unit + **34/34** E2E | k6 **7/8** (business_conflict open — §1) |

---

## 3. Bugs found & fixed during this verification (real, not test-weakening)

1. **`pressure.service.ts` unsupported-signal branch** — an index cast did not
   restrict runtime lookup, so unsupported signals were swallowed into the
   measured branch and returned without `missingEntities`. Fixed with explicit
   measured/unsupported membership checks (made 44 pressure tests meaningful).
2. **`command-center.validators.ts`** — `z.enum(...)` shadowed the documented
   `400 + allowed sections` contract (OpenAPI). Fixed → plain `z.string()`.
3. **`SectionState.tsx` (frontend)** — the loading node was returned even when
   envelope data existed, pinning **every Command Center card to its loading
   state forever**. Caught by the new live E2E; fixed and re-verified.
4. **`DigitalTwinPage.tsx`** — all 3 lint warnings fixed properly (subscription
   via `realtimeClient.onStateChange`, stable empty-array identities).
5. Test-fixture fixes only: `tables.test.ts` seed-floor restore (state
   dependency), `table-allocation.spec.ts` floor-release `beforeAll`,
   `smoke.spec.ts` menu locator scoped to the data table (Novelty 5 added a
   second visible name), dist rebuilt with the production `VITE_API_BASE_URL`.
   No assertion was deleted, relaxed, or skipped anywhere.

## 4. Known gaps (honest)

- No k6/perf coverage per novelty (one full-stack profile only).
- **k6 `business_conflict <5%` gate open (7/8 gates pass, 3/3 hardening runs):**
  the gate counts correctly-rejected CAS races; rate swings from 4.00% to
  20.04% with free-table state at start (1-table residue start → 7–9%,
  9-table baseline start → 20%) and failed 2 of 4 pre-hardening runs as well.
  Not weakened, not waived — needs an owner decision (fix the workload's
  get-then-post race design, or re-baseline the metric as informational).
- `SmartAllocationPanel` has no dedicated vitest file (covered by E2E).
- No Playwright spec for the N6 supply card specifically (component test +
  live endpoint instead); no E2E for single-table `/allocation/:tableNumber`.
- `api/node_modules` is still tracked in git history (forward-fix planned in
  the release commit plan; history-rewrite procedure documented, not executed).
- ~~Operational production config (CORS/secret provisioning) not in repo
  scope.~~ **Closed by release hardening:** CORS rules enforced at startup and
  live-verified, placeholder secrets rejected the moment a public origin is
  listed, `docs/PRODUCTION-ENVIRONMENT.md` + `docs/PRODUCTION-RELEASE-CHECKLIST.md`
  define the contract. What remains is operator-side (GitHub environment
  secrets, a real domain/TLS, a registry) — no deployment exists yet, so no
  `PRODUCTION CERTIFIED` claim is made.

## 5. Release verdict

**`CONDITIONAL_RELEASE_CANDIDATE`** — every code gate is green (542 + 113 + 34
+ clean lint/type/build + no live secrets + fail-closed config live-verified),
but two conditions remain open and are **not** claimed as passed:

1. **Operational configuration** that cannot live in this repository
   (production CORS value, secret provisioning, registry/infra credentials —
   `docs/PRODUCTION-ENVIRONMENT.md` defines the contract; operator-side).
2. **k6 `business_conflict <5%`** — fails 3/3 hardened-build runs
   (7.20% / 8.64% / 20.04%), pre-hardening spread 4.00–13.34%. All seven
   other thresholds pass in every run; mechanism documented in §1/§4;
   threshold deliberately not relaxed.

No `RELEASE_READY` / `PRODUCTION CERTIFIED` claim is made while either
condition is outstanding.
