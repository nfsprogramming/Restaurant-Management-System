import type { RequestHandler } from 'express';
import * as dashboardService from '../services/dashboard.service.js';

/**
 * Dashboard endpoint keeps the LEGACY raw shape (frontend/src/api/reports.ts
 * getDashboard -> DashboardStats): {totalRevenue, totalOrders,
 * activeOrdersCount, availableTablesCount, totalTables} — NOT enveloped.
 * Thin HTTP adapter (§8): auth/authz happen in the route, validation in the
 * validate middleware; this only calls the service and maps errors.
 */
/** GET /api/v1/reports/dashboard */
export const dashboardHandler: RequestHandler = async (_req, res, next) => {
  try {
    res.json(await dashboardService.getOverview());
  } catch (err) {
    next(err);
  }
};
