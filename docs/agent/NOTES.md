# Audit notes (December 2026)

## Fixed
- Fresh installs failed: three migrations sorted before the one creating their table. Renamed to 4_, 5_, 6_ with IF NOT EXISTS.
- Orders could be completed without payment; cancelled orders could be paid.
- Customers could read every order. Orders now record `customerId`.
- Tables could be freed while an order was open. Database now allows one open order per table.
- Logout did not end sessions. It now ends all sessions of that account (affects shared staff logins).
- Rate limit behind a proxy: set `TRUST_PROXY_HOPS`.
- Hardcoded personal admin account removed; demo password hint shows only in development.
- Added `createdAt` on orders and payments, CHECK constraints, and a reservations API with a Reserve page.
- Offline order no longer stays in the cart; service worker no longer caches error pages.

## Before deploying over existing data
1. Back up the database.
2. This must return no rows, or migration 7 fails:
   `SELECT "tableNumber" FROM "Order" WHERE status NOT IN ('COMPLETED','CANCELLED') GROUP BY 1 HAVING count(*) > 1;`
3. Prisma may warn that the old migration names are missing locally. The renamed SQL is safe to re-run. Try on a copy first.
4. Existing orders get the migration time as `createdAt` and no `customerId`, so customers will not see their old orders.
5. The seed never changes existing users. Delete or re-password the old `NFS` account in the database, and change that password anywhere else it was used. It remains in git history.

## Still open
- A PENDING order can be paid before the kitchen sees it (kept as original behaviour; decide).
- Staff seating a walk-in are not warned about an upcoming reservation.
- Guests can still order for any free table without proof of being there.
- Login token is in localStorage. `/api-docs` is public and the new routes are not in OpenAPI.
- Order list and reports load all rows; reports have no date filter yet.
- 3 high-severity npm advisories remain in the backend (`effect`, via Prisma); the offered fix is a breaking change.
- Not checked: the pages in a real browser, the Docker build, `deploy/` smoke and load scripts, `api/`.
