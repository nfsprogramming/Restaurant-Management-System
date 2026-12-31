# Production Release Checklist

**Date:** 2026-10-04 (release hardening pass)
**Verdict this checklist supports:** see `docs/10-NOVELTIES-FINAL-VERIFICATION.md` §5.

Status legend — every row is one of:

| Mark | Meaning |
|---|---|
| **DONE** | Executed and evidenced on this machine/stack in this pass (or earlier with current evidence) |
| **READY** | Mechanism exists, is tested/validated in-repo; needs a real target environment to exercise |
| **OPERATOR** | Cannot be completed inside this repository — requires the person deploying (secrets, domain, registry) |

## 1. Environment verification — **DONE**

- [x] `NODE_ENV=production` stack boots production-identical build (Caddy `:8080`
      → `rms-backend:local` container, `NODE_ENV=production` confirmed via `printenv`).
- [x] Environment contract documented: `docs/PRODUCTION-ENVIRONMENT.md`.
- [x] Local vs production profile differences documented (loopback HTTP allowed
      locally; https + real secrets required for any public origin).

## 2. Secret provisioning — **DONE (rules) / OPERATOR (real values)**

- [x] Secret files gitignored (`.env`, `.env.*` except `.env.example`) — verified `git check-ignore`.
- [x] Startup refuses placeholder secrets the moment a public origin is configured
      (fail-closed demo **d**, exit 1).
- [x] Full-tree secret scan: 1 real dev JWT found pasted in an untracked doc →
      value scrubbed **and rotated**; history scan clean (CI-parity pattern).
- [x] CI secret-scan step corrected (own placeholders allowlisted) — verified clean locally.
- [x] GitHub environment secrets documented (`STAGING_*`, `PRODUCTION_*`); deploy
      jobs no-op safely until configured.
- [ ] **OPERATOR:** provision real `JWT_SECRET` / `DATABASE_URL` / `SENTRY_DSN`
      from the platform secret store for the actual deployment; set GitHub secrets.

## 3. CORS configuration — **DONE**

- [x] Env-driven allowlist (`CORS_ORIGIN`), exact-match origin callback, `credentials: false`.
- [x] Production rejects: empty list, wildcard (incl. smuggled `a,*`), non-canonical
      entries, plain-`http://` non-loopback origins (fail-closed demos **a–c**).
- [x] Unit + HTTP tests: `backend-node/tests/cors.test.ts`, `tests/config.test.ts`.
- [x] Live verification on deployed stack: **8/8 probes** — allowed origins reflected,
      unexpected origins receive no `Access-Control-Allow-Origin`, preflight
      allowed/denied correctly, no `Access-Control-Allow-Credentials` ever.

## 4. Fail-closed configuration — **DONE**

- [x] All config violations exit **1** with one actionable line, no stack, no
      secret values (demos **a–f**).
- [x] Unreachable database → `Cannot connect to DATABASE_URL — refusing to start`,
      exit 1 (demo **g**).
- [x] Compose `${VAR:?…}` gates for `JWT_SECRET`, `CORS_ORIGIN`, `POSTGRES_*`.

## 5. Startup validation — **DONE**

- [x] Schema (types, ranges, enums, JWT ≥ 32), `DATABASE_URL` scheme,
      `JWT_EXPIRES_IN` duration format, CORS rules, placeholder/public-origin
      interaction — all enforced before the server listens.
- [x] Covered by `tests/config.test.ts` (21 cases incl. hardening additions).

## 6. Database initialization & backup — **DONE (mechanism) / OPERATOR (schedule)**

- [x] Migrations applied + seeded on the verification stack (`rms-db-1`,
      `global-setup` reseeds before every test run).
- [x] Migrations never run implicitly: explicit `docker compose run --rm migrate`
      (compose header contract); CI runs `prisma migrate deploy`.
- [x] Backup job exists (`docker compose run --rm backup`), pre-deploy backup
      gate wired into the production deploy job; DR restore drill documented
      (`docs/phase-18/PHASE-18-DR-VERIFICATION.md`).
- [ ] **OPERATOR:** real backup target/rclone config + retention schedule for production.

## 7. Reverse proxy & TLS — **READY / OPERATOR**

- [x] Caddy routes + `Caddyfile.routes` API proxying validated live (`:8080`).
- [x] TLS path implemented (ACME `DOMAIN`/`ACME_EMAIL`, HTTP→HTTPS redirect, HSTS
      served in production mode).
- [ ] **OPERATOR:** real domain + ACME email for the actual deployment (local
      verification deliberately runs plain HTTP on loopback).

## 8. Frontend build — **DONE**

- [x] `npm run typecheck` / `npm run lint` / `npm test` (113/113) / `npm run build` green.
- [x] `VITE_API_BASE_URL=/api/v1` enforced on every build path: local rebuilds,
      Docker ARG, and now the CI build step (`env:` added in `ci-cd.yml`).
- [x] Contract documented in `docs/PRODUCTION-ENVIRONMENT.md` §6 (bundled values
      are public — never put secrets in `VITE_*`).

## 9. Health checks — **DONE**

- [x] `/health`, `/health/ready` verified live; container `healthcheck` gates
      startup ordering (`rms-backend-1` healthy before smoke/E2E).
- [x] CI/deploy smoke curls health endpoints (staging/production smoke steps).

## 10. Monitoring & logging — **DONE (mechanism) / OPERATOR (endpoints)**

- [x] Structured pino logs with redaction (`authorization`, `cookie`, `password`,
      `token`, `accessToken`); config errors logged secret-free.
- [x] Prometheus `/metrics` + compose monitoring profile (Prometheus, Alertmanager,
      Grafana, exporters) validated in compose; Sentry optional (`SENTRY_DSN`).
- [x] Load-test evidence under `docs/phase-19/evidence/`.
- [ ] **OPERATOR:** real Sentry/Grafana projects, alert routing, on-call contacts.

## 11. Rate limiting — **DONE**

- [x] Auth rate limiting configured (`RATE_LIMIT_WINDOW_MS`/`RATE_LIMIT_MAX`) and
      covered by `backend-node/tests/rateLimit.test.ts`.
- [x] Values per-environment (tight locally-inappropriate values only in `.env.local`,
      documented as local-only).

## 12. Test suites — **DONE**

- [x] Backend: **542/542** (37 files), tsc 0, eslint 0 — executed this pass.
- [x] Frontend: **113/113** (14 files), tsc 0, oxlint 0, build PASS — executed this pass.
- [x] E2E against the **rebuilt hardened stack**: **34/34** (8 specs, 1.4 min).
- [x] No test weakened/skipped/deleted in hardening (CORS tests added).

## 13. Load tests — **DONE — 7/8 gates, `business_conflict` OPEN**

- [x] Three full 11-min k6 profiles on the hardened build (deployed Caddy
      stack, 120 VU peak), evidence in `docs/phase-19/evidence/`:
      - `k6-summary-hardening-20261004.json` — business_conflict **7.20%**
      - `k6-summary-hardening-seeded-20261005.json` — business_conflict **8.64%**
      - `k6-summary-hardening-baseline-20261005.json` — business_conflict
        **20.04%**, p95 http/order/payment/dashboard 865/1319/1121/990 ms
      - pre-hardening reference: `k6-summary-20261004.json` (4.00%) plus
        historical 4.90% / 5.36% / 13.34% from 10-03
- [x] **7/8 gates PASS in every run:** unexpected_failure 0.00%,
      server_error 0.00%, p95 http <2000 / order <3000 / payment <5000 /
      dashboard <2000 ms, 10–11k iterations, 0 interrupted.
- [ ] **`business_conflict <5%` FAILS 3/3 hardened-build runs.** Counts
      correctly-rejected CAS races (409 table-claim/kitchen); rate swings with
      free-table count at start (residue start → 7–9%, 9-free baseline → 20%);
      failed 2/4 pre-hardening runs too — not a hardening regression, but not
      passed either. Threshold **not** relaxed (weakening forbidden); needs
      owner decision: fix workload get-then-post race or re-baseline metric.

## 14. Deployment — **READY / OPERATOR**

- [x] Compose stack (base + local overlay) validated: `docker compose config --quiet`
      is part of CI; images build in CI (runtime/migrate/frontend targets).
- [x] CI pipeline committed: lint → typecheck → tests → security → docker →
      guarded staging/production deploy (no-op until secrets exist).
- [x] Migrations gated (`migrate` job, never implicit), pre-deploy backup gate.
- [ ] **OPERATOR:** configure GitHub environment secrets, runner/registry, and run
      one staging deploy before production.

## 15. Smoke tests — **DONE (local) / READY (CI)**

- [x] Post-deploy smoke exists in CI (`/health`, `/health/ready`, SPA root 200)
      and locally (`npm run test:e2e` — 34/34 against the deployed stack).

## 16. Rollback plan — **READY / OPERATOR**

- [x] Rollback documented (`PHASE-16-*` deployment strategy; image tags
      `v1.0.0`/`1e9c274` exist locally; migrations are forward-only with backup
      gate before migrate).
- [ ] **OPERATOR:** registry + previous-tag retention for the real deployment.

## 17. Documentation — **DONE**

- [x] `docs/PRODUCTION-ENVIRONMENT.md` — config contract + fail-closed behavior.
- [x] This checklist.
- [x] `docs/10-NOVELTIES-FINAL-VERIFICATION.md` refreshed with hardening evidence.
- [x] Runbooks/certifications carry correction banners (no stale GO/PRODUCTION
      CERTIFIED claims).

---

## Summary

| Section | DONE | READY | OPERATOR |
|---|---|---|---|
| 1–5 (config/CORS/fail-closed/validation/secrets rules) | all | — | secrets values |
| 6–11 (DB/TLS/build/health/monitoring/rate limit) | mechanisms | TLS, deploy | targets/domain |
| 12–13 (tests + load) | tests all executed current; load 7/8 gates | — | — | k6 `business_conflict` decision |
| 14–16 (deploy/smoke/rollback) | local paths | CI paths | secrets/registry |
| 17 (docs) | all | — | — |

**Repository-side release conditions: all resolved except one —
k6 `business_conflict <5%` (§13) fails 3/3 hardened-build runs and awaits an
owner decision; it is documented, not waived or weakened.**
**Deployment-side actions: explicitly listed, owner = operator, blocked only by
the absence of a real target environment.**
