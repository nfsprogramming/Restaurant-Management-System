# Instructions for the coding agent

Read `docs/agent/NOTES.md` (what changed, what is still open) before editing.

## Layout
- `frontend/`: React 19 + Vite PWA. `backend/`: Express + Prisma + PostgreSQL. `deploy/`: Docker Compose, Caddy, monitoring.
- `api/` and `backend-legacy-java-evidence/` are legacy. Do not deploy or extend them.

## Commands
- Frontend: `npm install && npx tsc -b && npx oxlint && npm test && npm run build`
- Backend: `npm install && npx prisma generate && npx prisma migrate deploy && npm run lint && npm test`
- Backend tests need a real, disposable PostgreSQL in `DATABASE_URL` plus `JWT_SECRET` (32+ characters). Without a database many tests skip, which is not a pass.
- Docker: see `deploy/docker-compose.yml` and `deploy/env.production.example`.

## Rules that must not regress
- An order becomes COMPLETED only through `/orders/:id/pay`. Cancelled orders cannot be paid.
- A customer sees only their own orders and reservations.
- One open order per table; a table with an open order cannot be freed or reserved by status change.
- No passwords or secrets in source. Production seeding requires the SEED_* variables.
- New migrations are numbered after `7_hardening`. Folders sort as text, so use `8_`, `9_`, then `9a_` (never `10_`).

## UI
- Black and gold. Tokens live in `frontend/src/styles/theme-gold.css`; reuse them, add no new colours in components.
- Headings use Cormorant Garamond. Reuse the components in `components/ui`.
- Avoid generic template looks: no decorative gradients, emoji icons or filler copy. Keep keyboard focus visible and check at phone width.
- Table selection uses `components/tables/TableRoom3D.tsx` and must keep the number buttons as the non-3D fallback.
