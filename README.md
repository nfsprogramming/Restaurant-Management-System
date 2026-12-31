# Restaurant OS

Role-aware restaurant management system with live order tracking, 3D dining floor map, kitchen display, billing with thermal receipt PDF export, table reservations, user management, and sales reporting.

## Features

- **Role-Based Access Control (RBAC)** — `ADMIN`, `STAFF`, and `CUSTOMER` accounts backed by bcrypt password hashing, HS256 JWTs, server-side token revocation (`tokenVersion`), and login + API rate limiting.
- **Dashboard & Operations** — live KPI cards (revenue, orders, active orders, free tables), active orders feed, top items, and table summary.
- **Orders & Kitchen Display** — create orders (staff & customer), track status (`PENDING → PREPARING → READY → SERVED → COMPLETED`), cancel orders, and prevent freeing tables with open orders.
- **3D Table Floor Map** — interactive Three.js dining room (`TableRoom3D`) with accessible numbered button fallback, full CRUD for tables (admin), and reservations API with availability checks.
- **Menu & Billing** — manage menu items and availability; compute Subtotal, 5% GST, Discount, and Final total server-side; record payments (`CASH`, `UPI`, `CARD`) with staff attribution (`handledBy`); animated thermal receipt printer modal that auto-downloads a crisp `.pdf` invoice (`invoice_<orderId>.pdf`).
- **Reports & Exports** — top-selling items, orders by status, CSV export (with formula-injection protection), print-safe PDF view, and Word `.doc` export.
- **Global Search (`Ctrl+K`)** — keyboard-first command palette across pages and actions.
- **In-App Notifications & PWA** — unread counts, mark read, delete/clear notifications, and Vite PWA manifest.

## Tech Stack

| Layer | Technologies |
| --- | --- |
| Frontend | React 19, TypeScript, Vite 8, React Router 7, Three.js, Vitest, Playwright |
| Backend | Node.js (>=20.19), Express 5, TypeScript, Prisma 7, PostgreSQL 17, Zod, jose, bcryptjs, helmet, pino, express-rate-limit |
| Infrastructure | Docker (multi-stage pinned Alpine images, non-root), Docker Compose, Nginx / Caddy, Render Blueprint (`render.yaml`), Vercel (`frontend/vercel.json`) |

## Prerequisites

- Node.js `>=20.19.0` and npm
- PostgreSQL `16+` (or Docker)

## Local Development (without Docker for app code)

1. Start PostgreSQL and configure `backend/.env` (copy from `backend/.env.example`; set `DATABASE_URL` and a 32+ char `JWT_SECRET`).
2. Backend:
   ```bash
   cd backend
   npm ci
   npx prisma generate
   npx prisma migrate deploy
   npm run db:seed
   node --import tsx --watch src/server.ts
   ```
   > Note: On Node 26 + Windows, `node --import tsx --watch src/server.ts` avoids `tsx watch` hangs. On Linux/macOS/Node 22, `npm run dev` also works.
3. Frontend:
   ```bash
   cd frontend
   npm ci
   npm run dev -- --port 5173
   ```
   Set `VITE_API_BASE_URL=http://localhost:5000/api/v1` in `frontend/.env` if running against a local backend port.
4. Open `http://localhost:5173`.

Demo accounts created by `npm run db:seed` in non-production environments (production requires `SEED_ADMIN_PASSWORD`, `SEED_STAFF_PASSWORD`, and `SEED_CUSTOMER_PASSWORD`):
- Admin: `admin` / `admin123`
- Staff: `staff` / `staff123`
- Customer: `customer` / `customer123`

## Docker

Run the full stack (PostgreSQL 17, non-root Node API, non-root Nginx SPA) with Docker alone:

```bash
cp .env.example .env
# Edit .env and set strong POSTGRES_PASSWORD and JWT_SECRET (32+ chars)
docker compose up --build -d
docker compose run --rm migrate
# Optional initial seed (requires SEED_*_PASSWORD in .env):
docker compose run --rm migrate npx tsx prisma/seed.ts
```

- **App URL:** `http://localhost:8080`
- **API health check:** `http://localhost:5000/health/ready`
- **Logs:** `docker compose logs -f`
- **Stop:** `docker compose down`
- **Reset database data:** `docker compose down -v`
- **Scan images for CVEs:** `trivy image restaurant-os-backend:1.0.0` or `docker scout cves restaurant-os-backend:1.0.0`

## Deployment

- **Backend + PostgreSQL (Render):** Deploy using [render.yaml](render.yaml) (Blueprint) or the Render CLI. Set `JWT_SECRET`, `CORS_ORIGIN` (your Vercel HTTPS URL), and optional `METRICS_TOKEN` in Render environment settings.
- **Frontend (Vercel):** Deploy `frontend/` using [frontend/vercel.json](frontend/vercel.json) with `VITE_API_BASE_URL` pointing to your Render backend (`https://<service>.onrender.com/api/v1`).

## Security Notes

- In production (`NODE_ENV=production`), `BCRYPT_ROUNDS` must be `>= 10`, `CORS_ORIGIN` must list explicit `https://` origins (no wildcards), and placeholder `JWT_SECRET` values are rejected at startup.
- `/api-docs` and `/openapi.json` are disabled by default in production (`ENABLE_API_DOCS=false`).
- `/metrics` returns `404` in production unless a matching bearer `METRICS_TOKEN` is configured.
- Password resets immediately revoke existing JWTs by incrementing `tokenVersion`.
- Global API rate limiting (`API_RATE_LIMIT_MAX=300` per minute) and stricter login rate limiting (`RATE_LIMIT_MAX=10` per 15 minutes) are enabled.

## Testing & Verification

```bash
# Frontend
cd frontend
npx tsc -b && npx oxlint && npm test && npm run build

# Backend (requires disposable PostgreSQL in DATABASE_URL and 32+ char JWT_SECRET)
cd backend
npm run typecheck && npm run lint && npm test && npm run build
```

## Project Structure

```text
.
├── backend/              # Express 5 + Prisma 7 + PostgreSQL API (active)
├── frontend/             # React 19 + Vite PWA + Three.js floor map (active)
├── deploy/               # Production Caddy + Compose + Prometheus/Grafana stack
├── docs/agent/NOTES.md   # Audit history & known trade-offs
├── docker-compose.yml    # Standalone Docker setup (db + backend + frontend)
├── render.yaml           # Render Blueprint (PostgreSQL + API)
├── .env.example          # Environment variable template
├── api/                  # Legacy prototype (do not extend)
└── backend-legacy-java-evidence/ # Original Java console app (do not extend)
```

## Limitations

- Auth JWTs are currently stored in `localStorage` on the web client (mitigated by strict CSP and zero unsafe HTML sinks; migrating to `HttpOnly` cookies is recommended for future hardening).
- 3 high-severity transitive advisories remain in backend dev/tooling dependencies (`effect` via Prisma 7; the offered fix is a breaking Prisma 8 major upgrade).
- `PENDING` orders can be paid before kitchen progression; guests can place orders for free tables without table-presence verification.
- Rasterized PDF tax invoices (`3×` DPI JPEG inside PDF 1.4) print sharply with full `₹` support but text is not selectable.

## License

MIT — see [LICENSE](LICENSE).
