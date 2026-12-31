import { Router } from 'express';
import { dashboardHandler } from '../controllers/dashboard.controller.js';
import { salesHandler } from '../controllers/report.controller.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validate } from '../middleware/validate.js';
import { reportQuerySchema } from '../validators/report.validators.js';

/**
 * Report routes.
 *
 * - `GET /reports/dashboard` → ADMIN + STAFF (doc 06 line 66 "Reports /
 *   dashboard stats: ADMIN ✓ | STAFF ✓"; doc 18 line 61 "Permissions: ADMIN,
 *   STAFF"; frontend `/dashboard` guard is ADMIN, STAFF). Legacy had no auth.
 * - `GET /reports/sales` → ADMIN only — Java's Generate Report exists solely
 *   in adminDashboard (Main.java:78,88); staff/customer menus have no report
 *   option; doc 19 line 54 "Java console gave reports to Admin only".
 * - CUSTOMER: 403 on both (doc 06 matrix "—").
 *
 * Validation: `reportQuerySchema` is intentionally EMPTY — no filters exist
 * (orders have no timestamps; legacy read no query params). Unknown query
 * keys are parsed-then-ignored, never honored (legacy Express parity).
 */
export const reportRouter = Router();

reportRouter.get(
  '/dashboard',
  authenticate,
  authorize('ADMIN', 'STAFF'),
  validate({ query: reportQuerySchema }),
  dashboardHandler,
);
reportRouter.get('/sales', authenticate, authorize('ADMIN'), validate({ query: reportQuerySchema }), salesHandler);
