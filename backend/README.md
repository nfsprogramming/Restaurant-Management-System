# Restaurant Management System — Node.js Backend

Production-structured Node.js + TypeScript + Express + Prisma backend replacing the Java console app (`backend/`) and the in-memory placeholder API (`api/`).

| Phase | Scope | Status |
| ----- | ----- | ------ |
| Phase 2 | Database layer (Prisma/PostgreSQL), app foundation, health, error/validation contract | ✅ verified |
| Phase 3 | Authentication, JWT, RBAC middleware, rate limiting | ✅ verified |
| Phase 4 | Users/Staff, Menu CRUD, derived categories (RBAC-guarded) | ✅ verified |
| Phase 5 | Tables (CRUD + status + availability) — no reservation system exists in Java | ✅ verified |
| Phase 6 | Orders + order items (creation, price snapshots, lifecycle, table integration) | ✅ verified |
| Phase 7 | Kitchen board queue + order workflow (validated state machine) | ✅ verified |
| Phase 8 | Billing — GST 5% bill computed on read (Java has no bill/invoice entity) | ✅ verified |
| Phase 9 | Payments — single `POST /orders/:id/pay` (CASH/UPI/CARD; no gateway/status/refund exists in Java) | ✅ verified |
| Phase 10 | Reports — legacy dashboard stats (ADMIN+STAFF) + additive `GET /reports/sales` (ADMIN, Java console parity) | ✅ verified |
| Phase 11 | Notifications + in-process domain events (in-app feed, post-commit bus — NODE_NATIVE_ENHANCEMENT; no email/SMS/push/WS/SSE exists anywhere) | ✅ verified |
| Phase 12 | File/storage audit — zero HTTP file surface (Java = 2 console-local `FileWriter` text exports only; no uploads/media/static anywhere), absence enforced by tests | ✅ verified |
| Phase 13 | System integration, security hardening, performance baseline, reliability & production readiness — 276 tests, CORS production guard, backup/restore drill, fuzz/concurrency proof, final audits + frontend handoff package | ✅ verified |
| Phase 14+ | FRONTEND FOUNDATION + API INTEGRATION (next) | not started |

## Stack

- **Runtime**: Node.js ≥ 20.19 (developed on v26)
- **Language**: TypeScript 5.9 (ESM, `strict`)
- **Web**: Express 5 + Helmet + CORS
- **Database**: PostgreSQL via Prisma 7 (`@prisma/adapter-pg` driver adapter)
- **Auth**: bcrypt (via `bcryptjs`), HS256 JWT (`jose`), `express-rate-limit`
- **Validation**: Zod 4
- **Logging**: Pino (redacted, request-id correlation)
- **Docs**: Swagger UI at `/api-docs`, spec at `/openapi.json`
- **Tests**: Vitest + Supertest
- **Lint/Format**: ESLint (flat config) + Prettier

## Quick start

```bash
# 1. Install
npm install

# 2. Configure
copy .env.example .env      # then set DATABASE_URL + JWT_SECRET

# 3. Database (local Docker example)
docker run -d --name rms-postgres --restart unless-stopped `
  -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres `
  -e POSTGRES_DB=restaurant -p 5432:5432 postgres:17-alpine

npm run db:deploy           # apply committed migrations (baseline + order-id sequence)
npm run db:seed             # 4 users, 7 menu items, 10 tables

# 4. Run
npm run dev                 # watch mode
npm run build && npm start  # production build
```

Swagger UI: <http://localhost:5000/api-docs>

## Scripts

| Script | Purpose |
| ------ | ------- |
| `npm run dev` | Dev server with `tsx watch` |
| `npm run build` | `prisma generate` + compile to `dist/` |
| `npm start` | Run compiled `dist/server.js` |
| `npm run typecheck` | `tsc --noEmit` (src + prisma + tests) |
| `npm test` | Vitest suite (DB tests auto-skip if DB unreachable) |
| `npm run lint` / `format` | ESLint / Prettier |
| `npm run db:generate` | Regenerate Prisma client |
| `npm run db:migrate` | Create/apply migrations in dev |
| `npm run db:deploy` | Apply committed migrations |
| `npm run db:seed` | Idempotent baseline seed |
| `npm run db:status` | Migration status |
| `npm run db:studio` | Prisma Studio |

## Environment (`.env`)

| Variable | Required | Notes |
| -------- | -------- | ----- |
| `DATABASE_URL` | ✅ | PostgreSQL connection string (Supabase URL goes here) |
| `JWT_SECRET` | ✅ | ≥ 32 chars, HS256 key |
| `JWT_EXPIRES_IN` | – | default `8h` |
| `PORT` | – | default `5000` |
| `NODE_ENV` | – | `development` \| `test` \| `production` |
| `CORS_ORIGIN` | – | comma-separated origins or `*`; **`*` refused when `NODE_ENV=production`** (Phase 13 fail-fast guard) |
| `LOG_LEVEL` | – | default `info` (`silent` in tests) |
| `BCRYPT_ROUNDS` | – | default `12` (tests use `4`) |
| `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW_MS` | – | login limiter, default 10 / 15 min |

Startup fails fast with a clear error when required config is missing or the database is unreachable.

**Frontend:** `frontend/.env` must set `VITE_API_BASE_URL=http://localhost:5000/api/v1`
(the client default `http://localhost:5000/api` targets the retired in-memory API),
and `CORS_ORIGIN` must include the Vite origin (`http://localhost:5173` and/or `5199`).

## HTTP contract

- Success: `{ "success": true, "data": … }` (login is flat — see contract doc)
- Error: `{ "success": false, "message": "…", "error": { "code": "…", "message": "…" }, "details": [ … ]? }`
- Every response carries `X-Request-Id`
- `GET /health` (also `/api/v1/health`) → liveness + `database: connected|unreachable`

## API surface (Phases 2-13)

```
GET  /health
GET  /api-docs                  OpenAPI UI
GET  /openapi.json              OpenAPI spec
POST /api/v1/auth/login         {username, password} → {success, user, token}
GET  /api/v1/auth/me            Bearer → {success, data:{id, username, role}}
POST /api/v1/auth/logout        Bearer → {success, message}

GET  /api/v1/menu               Bearer → raw MenuItem[] (search/category/available/sort params)
GET  /api/v1/menu/:id           Bearer → raw MenuItem
POST /api/v1/menu               ADMIN → raw MenuItem (optional client id; 409 duplicate)
PUT  /api/v1/menu/:id           ADMIN → raw MenuItem (partial patch)
DELETE /api/v1/menu/:id         ADMIN → {success:true}
GET  /api/v1/categories         Bearer → {success, data:[…distinct names]}

GET  /api/v1/users              ADMIN → {success, data:{items,page,limit,total}} (search/role/sort)
GET  /api/v1/users/:id          ADMIN → {success, data:user}
POST /api/v1/users              ADMIN → 201 {success, data:user}
PATCH /api/v1/users/:id         ADMIN → {success, data:user} ({role?, password?})

GET  /api/v1/tables             Bearer → raw RestaurantTable[] (?status= filter)
GET  /api/v1/tables/:tableNumber  Bearer → raw RestaurantTable
POST /api/v1/tables             ADMIN → 201 raw RestaurantTable (Java parity; 409 duplicate)
PUT  /api/v1/tables/:n/status   ADMIN+STAFF → raw RestaurantTable ({status}, any→any)

GET  /api/v1/orders             Bearer → raw Order[] (insertion order; items = price snapshots)
GET  /api/v1/orders/:orderId    Bearer → raw Order (case-insensitive ORD id; 404 "Order not found")
POST /api/v1/orders             STAFF+CUSTOMER → 200 raw Order ({tableNumber, items:[{foodId, quantity}]};
                                server resolves prices, claims table OCCUPIED, id ORD1001+)
PUT  /api/v1/orders/:id/status  ADMIN+STAFF → raw Order ({status}; validated lifecycle docs 07/15;
                                COMPLETED/CANCELLED free the table)
GET  /api/v1/orders/:id/bill    ADMIN+STAFF → raw Bill {orderId, items, subtotal, gst, discount,
                                finalTotal, status} (computed on read: gst = subtotal×0.05,
                                discount = 0 constant; no bill/invoice entity exists in Java)
POST /api/v1/orders/:id/pay     ADMIN+STAFF → {success, payment:{transactionId, orderId, amount,
                                method}, order} ({method: CASH|UPI|CARD} only — amount = server
                                finalTotal, TXN id from sequence; order → COMPLETED + table freed;
                                already paid/unknown → 400 "Invalid order or already paid")

GET  /api/v1/kitchen/orders     ADMIN+STAFF → raw Order[] (kitchen queue: active board statuses by
                                default, ?status= single-status filter; DB-ordered; Java has no
                                kitchen entity — the queue IS the orders table)

GET  /api/v1/reports/dashboard  ADMIN+STAFF → raw {totalRevenue, totalOrders, activeOrdersCount,
                                availableTablesCount, totalTables} (exact legacy 5-key contract;
                                revenue = Σ completed bills; no params — date filters don't exist)
GET  /api/v1/reports/sales      ADMIN → raw {totalOrders, completedOrders, cancelledOrders,
                                pendingOrders, totalRevenue, topSellingItems:[{name, quantitySold}]}
                                (additive JSON mirror of Java's console ReportService: top 3
                                dishes from COMPLETED orders only; STAFF 403 — console parity)

GET  /api/v1/notifications      Bearer → envelope {data:{items,page,limit,total}} (own feed, newest
                                first; rows = one per domain event × recipient; 404 for foreign ids;
                                no create endpoint — users cannot forge notifications)
GET  /api/v1/notifications/unread-count  Bearer → envelope {data:{count}} (cheap polling target)
GET  /api/v1/notifications/:id  Bearer → envelope Notification (own row only; missing/foreign = 404)
PATCH /api/v1/notifications/:id/read  Bearer → envelope Notification (idempotent set readAt)
POST /api/v1/notifications/read-all  Bearer → envelope {data:{updated}} (own feed only)
DELETE /api/v1/notifications/:id  Bearer → envelope {data:{id}} (own row only)
```

Roles: `ADMIN`, `STAFF`, `CUSTOMER` (exact Java enum values). Menu **reads** and
table **reads** = any authenticated role; menu **mutations** and `/users` = ADMIN
only; table **status** = ADMIN+STAFF; table **create** = ADMIN. **Orders**: reads =
every role (no owner field exists), create = STAFF+CUSTOMER (ADMIN excluded — Java
admin dashboard has none), status = ADMIN+STAFF; **kitchen queue**, **bill view**
and **payment** = ADMIN+STAFF (doc 06 "Kitchen board" / "Billing" / "Process
payment" rows — customers track via `/orders` and pay at the counter).
**Reports**: dashboard = ADMIN+STAFF (doc 06 lines 54/66), sales report = ADMIN
only (Java's Generate Report lived solely in the admin console menu).
**Notifications**: any authenticated role reads its own scoped feed (no role
gate — rows are ownership-scoped); every ADMIN+STAFF user receives a copy of
each domain event; CUSTOMER receives nothing (orders have no owner field).
Menu/table/order responses keep the legacy raw shapes; `/users`, `/categories`
and `/notifications` use the `{success, data}` envelope — see the Phase 4/5/6/11
contract docs.
**No file/media/storage endpoints exist** — Phase 12 audit: Java has exactly
two console-local text exports (`bill_<orderId>.txt`, `sales_report.txt` via
`FileWriter`) and zero upload/image/attachment code, so this API declares no
upload/download/static/media routes (every probe → 404), ships no multipart
parser and no storage configuration; report CSV stays client-side and
invoices stay browser print-to-PDF (docs 06:67 / 14:59 / 19:24).
**No WebSocket/SSE/email/SMS/push endpoints exist anywhere** — Java, legacy
Express, and this backend all have zero such code; the real-time model is HTTP
polling (`unread-count` / list at ≥10s, frontend `usePolling.ts`).
**No `/reservations` endpoints exist** — Java has no reservation model.
**No order-item edit/delete endpoints exist** — Java has none (items are fixed at
creation); no tax/discount on orders — GST 5% belongs to billing (Phase 8).
**No kitchen entity/stations/priority/item-status/notes/timestamps exist** — the
kitchen workflow is the order status lifecycle itself (see Phase 7 docs).

## Testing notes

- Tests seed the database automatically (`tests/global-setup.ts`, idempotent).
- Database/auth tests **skip** (and say so) when `DATABASE_URL` is unreachable — the suite still passes honestly.
- No mock auth anywhere: logins always hit the real database.

## Documentation

- `docs/backend-migration/PHASE-2-DATABASE-VERIFICATION.md` — schema ↔ Java verification
- `docs/backend-migration/PHASE-3-AUTH-CONTRACT.md` — frontend auth contract
- `docs/backend-migration/PHASE-3-SECURITY-AUDIT.md` — security audit
- `docs/backend-migration/PHASE-4-MASTER-DATA-API-CONTRACT.md` — users/menu/categories contract
- `docs/backend-migration/PHASE-4-COMPATIBILITY-AUDIT.md` — Java/legacy/Node comparison
- `docs/backend-migration/PHASE-5-TABLE-RESERVATION-API-CONTRACT.md` — table API contract
- `docs/backend-migration/PHASE-5-COMPATIBILITY-AUDIT.md` — table/reservation audit
- `docs/backend-migration/PHASE-5-IMPLEMENTATION-REPORT.md` — phase status report
- `docs/backend-migration/PHASE-6-ORDER-API-CONTRACT.md` — order API contract
- `docs/backend-migration/PHASE-6-COMPATIBILITY-AUDIT.md` — order/Java compatibility audit
- `docs/backend-migration/PHASE-6-IMPLEMENTATION-REPORT.md` — phase status report
- `docs/backend-migration/PHASE-7-KITCHEN-API-CONTRACT.md` — kitchen queue + workflow contract
- `docs/backend-migration/PHASE-7-COMPATIBILITY-AUDIT.md` — kitchen/workflow compatibility audit
- `docs/backend-migration/PHASE-7-IMPLEMENTATION-REPORT.md` — phase status report
- `docs/backend-migration/PHASE-8-BILLING-INVOICE-API-CONTRACT.md` — billing API contract
- `docs/backend-migration/PHASE-8-COMPATIBILITY-AUDIT.md` — billing/Java compatibility audit
- `docs/backend-migration/PHASE-8-IMPLEMENTATION-REPORT.md` — phase status report
- `docs/backend-migration/PHASE-9-PAYMENT-API-CONTRACT.md` — payment API contract
- `docs/backend-migration/PHASE-9-PAYMENT-STATE-MACHINE.md` — payment/order state machine
- `docs/backend-migration/PHASE-9-COMPATIBILITY-AUDIT.md` — payment/Java compatibility audit
- `docs/backend-migration/PHASE-9-IMPLEMENTATION-REPORT.md` — phase status report
- `docs/backend-migration/PHASE-10-REPORTING-API-CONTRACT.md` — reports API contract
- `docs/backend-migration/PHASE-10-METRIC-DEFINITIONS.md` — metric dictionary (every number defined)
- `docs/backend-migration/PHASE-10-COMPATIBILITY-AUDIT.md` — reporting/Java compatibility audit
- `docs/backend-migration/PHASE-10-NODE-ENHANCEMENTS.md` — endpoints beyond Java, explicitly marked
- `docs/backend-migration/PHASE-10-PERFORMANCE-AUDIT.md` — measured latencies + EXPLAIN ANALYZE
- `docs/backend-migration/PHASE-10-IMPLEMENTATION-REPORT.md` — phase status report
- `docs/backend-migration/PHASE-11-EVENT-ARCHITECTURE.md` — actual vs migrated event/realtime architecture
- `docs/backend-migration/PHASE-11-NOTIFICATION-MATRIX.md` — event → audience → channel → template matrix
- `docs/backend-migration/PHASE-11-EVENT-CATALOG.md` — producers, payloads, delivery semantics
- `docs/backend-migration/PHASE-11-NOTIFICATION-REALTIME-API-CONTRACT.md` — feed endpoints + polling guidance
- `docs/backend-migration/PHASE-11-COMPATIBILITY-AUDIT.md` — Java/legacy/Node comparison
- `docs/backend-migration/PHASE-11-IMPLEMENTATION-REPORT.md` — phase status report
- `docs/backend-migration/PHASE-12-STORAGE-ARCHITECTURE.md` — actual vs migrated file/media/storage architecture
- `docs/backend-migration/PHASE-12-FILE-SECURITY-MATRIX.md` — 18-row file security control matrix (populated from Java)
- `docs/backend-migration/PHASE-12-FILE-API-CONTRACT.md` — the contract of absence: probe paths, errors, sanctioned exports
- `docs/backend-migration/PHASE-12-COMPATIBILITY-AUDIT.md` — 20-row Java/legacy/Node file comparison
- `docs/backend-migration/PHASE-12-NODE-ENHANCEMENTS.md` — posture/verification additions beyond Java, explicitly marked
- `docs/backend-migration/PHASE-12-IMPLEMENTATION-REPORT.md` — phase status report
- `docs/backend-migration/PHASE-13-SYSTEM-INVENTORY.md` — complete runtime/DB/HTTP/docs inventory
- `docs/backend-migration/PHASE-13-FINAL-API-COMPATIBILITY-MATRIX.md` — every path vs Java/legacy (EXACT/ENHANCED/ENFORCED)
- `docs/backend-migration/PHASE-13-AUTHORIZATION-MATRIX.md` — endpoint × role matrix, verified
- `docs/backend-migration/PHASE-13-SECURITY-AUDIT.md` — controls, findings ledger, integrity SQL
- `docs/backend-migration/PHASE-13-DEPENDENCY-AUDIT.md` — dep tree + npm audit disposition
- `docs/backend-migration/PHASE-13-EXTERNAL-DEPENDENCY-MATRIX.md` — env vars + external systems
- `docs/backend-migration/PHASE-13-STATE-MACHINE-AUDIT.md` — order/table/payment/user machines
- `docs/backend-migration/PHASE-13-PERFORMANCE-AUDIT.md` — query/N+1/index review
- `docs/backend-migration/PHASE-13-PERFORMANCE-BASELINE.md` — measured percentiles (server + client)
- `docs/backend-migration/PHASE-13-BACKUP-RESTORE-PLAN.md` — procedure + executed drill
- `docs/backend-migration/PHASE-13-FINAL-MIGRATION-SCORECARD.md` — phase-by-phase grades
- `docs/backend-migration/PHASE-13-DOCUMENTATION-INDEX.md` — all project docs, indexed
- `docs/backend-migration/PHASE-13-FINAL-PRODUCTION-READINESS-REPORT.md` — final verdict + next phase
- `docs/frontend-integration/*` — 13-file frontend handoff package (Phase 14 input)
