# Production Environment Contract

Single source of truth for how this system is configured in production, what is
validated at startup, and what refuses to boot. Written by the final release
hardening pass; every rule below is enforced in code or in the compose file —
this document describes, it does not replace, the enforcement.

**Enforcement points**

| Layer | File | Behavior on violation |
|---|---|---|
| Schema + semantic validation | `backend-node/src/config/env.ts` (`loadEnv`) | One actionable line on stderr, exit code 1, no stack, never echoes other values |
| CORS policy | `backend-node/src/config/cors.ts` (`assertValidCorsOrigin`) | Same fail-fast exit (called from `loadEnv`) |
| Database availability | `backend-node/src/server.ts` (`pingDatabase(5000)`) | `Cannot connect to DATABASE_URL — refusing to start`, exit 1 |
| Compose required variables | `deploy/docker-compose.yml` (`${VAR:?msg}`) | Compose refuses to start the service |
| Build-time frontend config | `frontend` `VITE_API_BASE_URL` | Must be `/api/v1` behind the reverse proxy (see §6) |

## 1. Startup validation (fail-closed)

The backend refuses to start when any of the following is true:

| Check | Enforced in | Error names |
|---|---|---|
| `NODE_ENV` ∈ development/test/production | zod enum | `NODE_ENV` |
| `DATABASE_URL` present, `postgres://` or `postgresql://` scheme | zod + scheme check | `DATABASE_URL` (value never printed) |
| `JWT_SECRET` ≥ 32 characters | zod min | `JWT_SECRET` (value never printed) |
| `JWT_EXPIRES_IN` matches a signed duration (`8h`, `30m`, `3600s`) | duration regex | `JWT_EXPIRES_IN` |
| `CORS_ORIGIN` non-empty | `assertValidCorsOrigin` | `CORS_ORIGIN` |
| `CORS_ORIGIN` has no `*` when `NODE_ENV=production` | same | `CORS_ORIGIN` |
| Every production entry is a bare `scheme://host[:port]` origin (no path, no trailing slash) | same | offending entry |
| Production entries are `https://` — `http://` allowed only for `localhost`, `127.0.0.1`, `[::1]` | same | offending entry |
| Production `JWT_SECRET` is not a placeholder (`ci-only-`, `local-dev-`, `local-only`, `changeme`, `example-`) **while any non-loopback origin is listed** | `loadEnv` | `JWT_SECRET` is a placeholder … |
| Database answers a ping within 5 s | `server.ts` | `DATABASE_URL` (value never printed) |
| Numeric ranges (PORT, BCRYPT_ROUNDS 4–15, rate limits, kitchen/flow knobs) | zod | variable name |

Placeholder secrets remain acceptable **only** for loopback-only production
profiles (the local verification stack) and for `NODE_ENV=test` — this is the
explicit line between "configured locally" and "configured in production": the
first public origin in `CORS_ORIGIN` makes placeholder secrets fatal.

## 2. Required production variables

Source of truth for real deployments: platform secret store (or the
gitignored `deploy/.env.local` for the local verification stack only).

| Variable | Required | Secret | Notes |
|---|---|---|---|
| `NODE_ENV` | yes (`production`) | no | zod enum |
| `DATABASE_URL` | yes | **yes** | postgres scheme enforced; never logged; `sslmode=require` expected off-box |
| `JWT_SECRET` | yes | **yes** | ≥ 32 chars; placeholder rejected when any public origin is listed |
| `CORS_ORIGIN` | yes | no | explicit origin list — see §3 |
| `PORT` | no (5000) | no | internal only; reverse proxy terminates public traffic |
| `LOG_LEVEL` | no (`info`) | no | production recommendation: `warn` |
| `JWT_EXPIRES_IN` | no (`8h`) | no | duration format enforced |
| `BCRYPT_ROUNDS` | no (12) | no | 4–15; local stack lowers it for speed |
| `RATE_LIMIT_WINDOW_MS` / `RATE_LIMIT_MAX` | no | no | auth endpoint limiting |
| `SENTRY_DSN` | no | **yes** | empty disables Sentry; DSN embeds a project key |
| `SENTRY_RELEASE` | no (`dev`) | no | set to the deployed revision |

Compose-level requirements (`deploy/docker-compose.yml`): `JWT_SECRET`,
`CORS_ORIGIN` and `POSTGRES_*` are `${VAR:?…}`-gated — compose itself refuses
to start without them.

## 3. CORS policy by environment

| | development / test | production |
|---|---|---|
| `*` (wildcard) | allowed (default) | **fatal** — including smuggled inside a list (`https://a,*`) |
| empty value | fatal | fatal |
| entry format | bare origins required (typos fail fast) | bare origins required |
| plain `http://` | allowed | only loopback hosts (local verification stack) |
| credentials (`Access-Control-Allow-Credentials`) | never sent | never sent — auth is a bearer header, not cookies |
| request without `Origin` | served (non-browser clients) | served |
| origin not in list | response served, **no ACAO header** (browser cannot read it) | same |

Allowed origins are compared exactly (case-sensitive canonical form). Test
coverage: `backend-node/tests/cors.test.ts` (config + HTTP behavior) and
`backend-node/tests/config.test.ts` (startup validation).

## 4. Secrets rules

- Secret files are gitignored by root `.gitignore` (`.env`, `.env.*` except
  `.env.example`): `backend-node/.env`, `deploy/.env.local`, `frontend/.env`
  exist only on the local machine.
- Committed env files are **examples only** and contain placeholder values
  (`USER:PASSWORD`, `local-only-not-a-secret`, `ci-password-not-a-secret`).
- The repo history scan (CI step "Secret scan") uses an explicit allowlist of
  those placeholders and fails the build on anything else.
- Secrets are never logged: pino redacts `authorization`/`cookie`/`password`/
  `token`/`accessToken`; startup errors name the variable, never the value.
- The one real secret ever pasted into a document (a local dev JWT in
  `docs/deployment/PHASE-16-ENVIRONMENT-MATRIX.md`, never committed) was
  scrubbed and the value rotated during release hardening.

## 5. CI/CD secret provisioning (GitHub)

Workflow `.github/workflows/ci-cd.yml` reads environment secrets; deploy jobs
no-op with a notice until they exist (never fail CI by themselves):

| Secret | Environment | Used for |
|---|---|---|
| `STAGING_HOST`, `STAGING_SSH_KEY`, `STAGING_BASE_URL` | `staging` | SSH deploy + smoke |
| `PRODUCTION_HOST`, `PRODUCTION_SSH_KEY`, `PRODUCTION_BASE_URL`, `PRODUCTION_DOMAIN` | `production` | backup → deploy → smoke |

In-workflow literals (`ci-password-not-a-secret`, `ci-only-jwt-secret-…`) are
test-only fixtures for the ephemeral CI Postgres service, allowlisted in the
history scan by design.

## 6. Frontend build-time configuration

| Variable | Value in production | Secret |
|---|---|---|
| `VITE_API_BASE_URL` | `/api/v1` (Caddy/proxy path) | **no — public once bundled** |

If unset, Vite bakes the developer fallback `http://localhost:5000/api/v1`,
which points at an unreachable host from any real deployment. Every build
path must set it: CI (`env:` on the build step), Dockerfile `ARG`, and local
rebuilds (`$env:VITE_API_BASE_URL='/api/v1'; npm run build`). Never prefix it
`VITE_` for anything that must stay secret.

## 7. Profile comparison

| | Local verification stack | Production |
|---|---|---|
| `NODE_ENV` | `production` (compose default) | `production` |
| `CORS_ORIGIN` | `http://localhost:8080,…` (loopback, plain http allowed) | `https://app.example.com` style list |
| `JWT_SECRET` | `local-dev-…` placeholder (allowed: loopback-only) | real secret from store (placeholder fatal) |
| TLS | none (localhost HTTP) | terminated by Caddy/ACME (`DOMAIN`, `ACME_EMAIL`) |
| Database | `rms-postgres` container, local volume | managed Postgres, `sslmode=require` |

## 8. Operator verification commands

```bash
# Config refuses wildcard in production (expect one-line error, exit 1)
NODE_ENV=production CORS_ORIGIN='*' DATABASE_URL=postgresql://x JWT_SECRET=<32+> node dist/server.js

# Live CORS headers (expect ACAO for listed origin, none for a stranger)
curl -si -H 'Origin: https://yourdomain.example.com' https://api.example.com/health | grep -i access-control
curl -si -H 'Origin: https://evil.example.com'     https://api.example.com/health | grep -i access-control  # no header

# Database fail-closed (expect refusal + exit 1)
DATABASE_URL=postgresql://wrong:wrong@unreachable:5432/x node dist/server.js
```
