import { http } from './client';
import type { DashboardStats, SalesReport } from './types';

/** GET /reports/dashboard — 5-key legacy stats (ADMIN + STAFF). */
export function getDashboard(): Promise<DashboardStats> {
  return http.get<DashboardStats>('/reports/dashboard');
}

/** GET /reports/sales — Java ReportService projection (ADMIN only). */
export function getSales(): Promise<SalesReport> {
  return http.get<SalesReport>('/reports/sales');
}

export const getSalesReport = getSales;
