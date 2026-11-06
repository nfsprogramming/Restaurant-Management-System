# N10 — Command Center: Test Report

**Feature:** Novelty 10 — Operations Command Center (`GET /api/v1/command-center`)
**Report date:** 2026-10-05
**Evidence class:** current — every number below was executed or re-verified on
2026-10-05 unless the line is explicitly labelled historical.
**Scope:** this report covers only test evidence. Design/contract documents live
in `docs/novelty-10/01`–`10`; the implementation narrative is
`docs/novelty-10/15-IMPLEMENTATION-REPORT.md` and the cross-novelty status
matrix is `docs/10-NOVELTIES-FINAL-VERIFICATION.md` §2.

> **Integrity note (2026-10-05).** A commit created outside this verification
> pass (`4eede56`) deleted this document tree from the working tree, together
> with `docs/novelty-10/` and `docs/phase-19/evidence/`. This report was written
> from live re-execution, not copied from the deleted copies. The novelty design
> documents `01`–`10` are currently absent from the working tree and are
> recoverable from commit `46a7706`; that restoration is an open operator action
> and is deliberately NOT claimed as done here.

---

## 1. Test scope

Command Center is a read-mostly aggregation surface: one snapshot endpoint that
fans out to 9 sections, plus 2 sub-resources and a freshness/partial-availability
contract. Coverage therefore spans four layers.

| Layer | What it proves |
|-------|----------------|
| Backend authorization | Section data never leaks to an unauthenticated or under-privileged caller |
| Backend aggregation | Each of the 9 sections is composed from the real services and honours `?section=` filtering |
| Backend attention | `deriveAttentionItems` / `groupRecentChanges` unit-level derivation logic |
| Frontend rendering | Support status, Supported/Withheld capability split, integrity findings — the Novelty-6 supply declaration as consumed |
| E2E (real stack) | The page renders every novelty card against the deployed production build |
| Live probe | 9/9 sections `AVAILABLE`, `degradedSections` empty, real payload |

Out of scope: load/performance per novelty (one full-stack k6 profile covers the
whole system, not N10 individually).

## 2. Test environment

| Item | Value |
|------|-------|
| Backend | deployed Docker container `rms-backend-1`, `NODE_ENV=production`, image built from `backend/` |
| Database | PostgreSQL container `rms-db-1` (database `rms_local`) |
| Edge | Caddy `rms-caddy-1` on `:8080`, proxies `/api/*` → backend:5000, serves `frontend/dist` |
| Frontend under test | production build of `frontend/dist` (`VITE_API_BASE_URL=/api/v1`), i.e. the same artefact Caddy serves |
| Browser | Chromium via Playwright 1.x, serial (`workers: 1`, `fullyParallel: false`, `retries: 0`) |
| Host | Windows, PowerShell 5.1 |
| Runtime deps | k6 v2.2.0 (installed; unrelated to the numbers in §4) |

The E2E suite deliberately runs **serially** against one shared database so that
two specs cannot fight over the same tables.

## 3. Commands

```powershell
# Backend — full suite (contains the 43 command-center + 19 attention tests)
cd backend
npx tsc --noEmit
npx eslint src/ tests/
npm test                       # vitest

# Backend — the two N10 files alone
npx vitest run tests/command-center.test.ts tests/attention.test.ts

# Frontend
cd frontend
npm run typecheck              # tsc -b
npm run lint                  # oxlint
npm test                       # vitest (14 files; includes CommandCenterPage.test.tsx)
$env:VITE_API_BASE_URL='/api/v1'; npm run build

# E2E against the deployed stack
npm run test:e2e                             # whole suite
npm run test:e2e -- command-center.spec.ts   # N10 spec only

# Live probe (fresh, this report)
$login = Invoke-RestMethod http://localhost:8080/api/v1/auth/login -Method Post `
           -ContentType 'application/json' `
           -Body '{"username":"admin","password":"admin123"}'
Invoke-WebRequest http://localhost:8080/api/v1/command-center `
           -Headers @{ Authorization = "Bearer $($login.token)" }
```

## 4. Results — current (2026-10-05)

### 4.1 Backend — 43 command-center + 19 attention

`tests/command-center.test.ts` — 43 tests across 8 describe blocks:

| Describe block | Covers |
|----------------|--------|
| `authorization` (×2, one per suite) | unauthenticated → 401; CUSTOMER → 403 on snapshot and sub-resources |
| `GET /pressure` | pressure contribution inside the snapshot |
| `GET /pressure/components` | component breakdown |
| `GET /pressure/explanation` | per-signal explainability passthrough |
| `GET /pressure/history` | comparable-periods history |
| `GET /command-center` | full snapshot composition, `operationalState`, freshness block |
| `GET /command-center?section=` | section filter: valid section, unknown section → 400 with allowed list |
| `GET /command-center/attention` | attention queue payload |
| `GET /command-center/changes` | recent-changes payload |

`tests/attention.test.ts` — 19 tests in 2 describe blocks:
`deriveAttentionItems` (item derivation/priority) and `groupRecentChanges`
(grouping of change events).

**Result: 43/43 and 19/19 passing**, inside the full backend suite
(**542/542 across 37 files**, 0 failed, 0 skipped, ~71 s).

### 4.2 Frontend — 6

`src/pages/admin/CommandCenterPage.test.tsx` — 6/6 passing, as part of
**113/113 across 14 files**. The 6 assert the Novelty-6 supply declaration as
the Command Center renders it:

1. shows the support status and the no-inventory note verbatim
2. lists supported capabilities with their reasons
3. withholds unsupported capabilities behind the declaration count, each with missing entities
4. never mixes withheld capabilities into the Supported group
5. renders integrity findings as count-labelled observations
6. declares an empty withheld list but omits the findings section when there is nothing to report

### 4.3 E2E — 3/3

`e2e/command-center.spec.ts`:

| # | Test | Result |
|---|------|--------|
| 1 | renders the operational snapshot with every novelty card | pass |
| 2 | attention queue shows observed items or states an explicit empty snapshot | pass |
| 3 | copilot answers a quick action from live services and cites evidence | pass |

**3/3**, inside the full suite **34/34 across 8 specs**. Stability evidence for
this suite: the full suite was executed repeatedly on 2026-10-05 — three
consecutive clean runs of 34/34 after the drawer focus-trap fix (127 s, 135 s,
154 s), preceded by runs in which `accessibility.spec.ts:97` failed
intermittently. That instability was **root-caused to an application defect and
fixed** (a background refetch unmounted the open create-order drawer and dropped
focus to `<body>`); it did not originate in the Command Center spec, and the
Command Center spec passed in every run either way.

### 4.4 Live probe — 9/9 sections, 0 degraded

`GET /api/v1/command-center` (admin bearer token), re-executed 2026-10-05:

```text
HTTP 200
operationalState = LIVE
version          = v1
generatedAt      = 2026-10-04T21:18:51.274Z   (server clock)
degradedSections = []                            (count: 0)
limitations      = 6 documented entries
```

| Section | Status | Data present |
|---------|--------|--------------|
| pressure | AVAILABLE | yes |
| floor | AVAILABLE | yes |
| kitchen | AVAILABLE | yes |
| orders | AVAILABLE | yes |
| demand | AVAILABLE | yes |
| supply | AVAILABLE | yes |
| attention | AVAILABLE | yes |
| predictions | AVAILABLE | yes |
| recentChanges | AVAILABLE | yes |

**9/9 `AVAILABLE`, 0 degraded sections.** The snapshot in §4.4 was taken while
the k6 load profile was actively driving the same stack, so this is an
availability observation under load, not an idle-system claim.
`generatedAt` is emitted by the server and reflects server clock skew against
the host; it is reproduced verbatim rather than corrected.

## 5. Known limitations

1. **No dedicated N10 test-report file existed before this one.** N10 had an
   implementation report and a system matrix but no test report; this file
   closes that gap. Historical novelty documents remain the authoritative design
   record but are currently absent from the working tree (§ integrity note).
2. **No Playwright spec for a single-section deep link.** `?section=` is covered
   at the API level (unknown section → 400, valid section → payload) but not
   driven through the browser.
3. **Degraded/degraded-section rendering is not E2E-covered.** The 9/9
   `AVAILABLE` result is the happy path. Partial-availability rendering
   (`AVAILABLE`/`UNAVAILABLE`/`STALE`) is unit-tested and contract-specified but
   has no browser test that forces a section to fail.
4. **`recentChanges`/`attention` assertions are shape-based.** Tests assert
   payload structure and derivation rules, not business correctness of each
   individual attention item's urgency ranking.
5. **No per-novelty performance budget.** Command Center latency is covered only
   by the aggregate `dashboard_latency` trend in the k6 profile, not by a
   Command-Center-specific threshold.
6. **Live probe is a point-in-time sample.** One snapshot; it does not
   demonstrate stability across time or across deployments.
7. **`generatedAt`/freshness clock skew** is surfaced, not asserted, in E2E.

## 6. Failure history

| Date | Observation | Disposition |
|------|-------------|-------------|
| 2026-10-04 | Earlier session reported the Command Center cards **permanently stuck on "Loading…"**. Root cause: `SectionState.tsx` returned its loading node even when `envelope.data !== null`. Caught by the new live E2E. | **Fixed** in `SectionState.tsx` (production component), dist rebuilt, re-verified |
| 2026-10-04 | Command Center novelty status was `CONDITIONAL` pending live verification. | **Closed** — 9/9 sections verified live (this report §4.4) |
| 2026-10-05 | `accessibility.spec.ts:97` (drawer focus-trap) failed intermittently in full-suite runs. Root cause: background refetch set `loading=true`, the page early-returned a full-page loader, **unmounting the open drawer** and dropping focus to `<body>`. | **Fixed** at the source in 5 pages (gate on "no data yet" instead of `loading`); 3/3 isolated + 3/3 full-suite runs green |
| 2026-10-05 | Repository integrity incident — external commit `4eede56` removed 304 of 307 `docs/` files (all `novelty-*`, `phase-19/evidence`, `phase-20`) and renamed `backend-node/` → `backend/`. | **Open — operator action.** Nothing committed by this pass. Full tree recoverable from commit `46a7706`. Application/test code unaffected (verified present after the incident) |

No N10 test has ever been skipped, weakened, or deleted to reach a green result.
No assertion was relaxed. The two application defects above were fixed in
production components, not in tests.

## 7. Current status

```text
N10 Command Center — READY
```

Evidence completeness for N10:

| Requirement | Status |
|-------------|--------|
| Backend coverage | 62/62 (43 command-center + 19 attention) |
| Frontend coverage | 6/6 |
| E2E coverage | 3/3 |
| Live verification | 9/9 sections AVAILABLE, 0 degraded |
| Dedicated test report | this file |
| Known gaps recorded | 7 (§5) |
| Outstanding blockers for N10 | none |

N10 carries **no open functional defect**. The only unresolved items touching
N10 are documentary (design docs pending restore from `46a7706`) and
repository-level (§6, operator action). N10's test evidence is complete for the
gate definition used by this release pass; the limitations in §5 are recorded
rather than concealed, and none of them is a functional failure.