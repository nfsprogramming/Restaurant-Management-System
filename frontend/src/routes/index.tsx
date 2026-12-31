// Application routes.
// Two shells: staff/admin (AppShell + sidebar) and customer (CustomerLayout).
// Pages are code-split; guards enforce authentication and roles.
/* oxlint-disable react/only-export-components -- router config co-locates lazy
   component references with the exported router object (standard react-router pattern) */

import { lazy, Suspense } from 'react';
import type { ComponentType } from 'react';
import { createBrowserRouter, Navigate } from 'react-router-dom';
import type { RouteObject } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { LoadingBlock } from '../components/ui/Button';
import type { Role } from '../api/types';
import { RequireAuth, RoleGate, RoleHome } from './guards';
import { NotFoundPage, UnauthorizedPage } from '../pages/auth/StatusPages';

const LoginPage = lazy(() => import('../pages/auth/LoginPage'));

const CommandCenterPage = lazy(() => import('../pages/admin/CommandCenterPage'));
const DashboardPage = lazy(() => import('../pages/admin/DashboardPage'));
const OrdersPage = lazy(() => import('../pages/admin/OrdersPage'));
const OrderDetailPage = lazy(() => import('../pages/admin/OrderDetailPage'));
const KitchenPage = lazy(() => import('../pages/admin/KitchenPage'));
const FlowPage = lazy(() => import('../pages/admin/FlowPage'));
const TablesPage = lazy(() => import('../pages/admin/TablesPage'));
const MenuPage = lazy(() => import('../pages/admin/MenuPage'));
const BillingPage = lazy(() => import('../pages/admin/BillingPage'));
const ReportsPage = lazy(() => import('../pages/admin/ReportsPage'));
const UsersPage = lazy(() => import('../pages/admin/UsersPage'));
const NotificationsPage = lazy(() => import('../pages/admin/NotificationsPage'));
const DigitalTwinPage = lazy(() => import('../pages/admin/DigitalTwinPage'));

const CustomerLayout = lazy(() => import('../pages/customer/CustomerLayout'));
const CustomerMenuPage = lazy(() => import('../pages/customer/CustomerMenuPage'));
const CustomerCartPage = lazy(() => import('../pages/customer/CustomerCartPage'));
const CustomerReservePage = lazy(() => import('../pages/customer/CustomerReservePage'));
const CustomerOrdersPage = lazy(() => import('../pages/customer/CustomerOrdersPage'));
const CustomerOrderPage = lazy(() => import('../pages/customer/CustomerOrderPage'));

function lazyPage(Page: ComponentType) {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <Page />
    </Suspense>
  );
}

function gated(roles: Role[], Page: ComponentType) {
  return (
    <RoleGate roles={roles}>
      <Suspense fallback={<LoadingBlock />}>
        <Page />
      </Suspense>
    </RoleGate>
  );
}

const staffRoles: Role[] = ['ADMIN', 'STAFF'];

const staffRoutes: RouteObject[] = [
  { index: true, element: <RoleHome /> },
  // Novelty 10 Command Center is the operational entry point for ADMIN+STAFF,
  // matching the backend guard on GET /api/v1/command-center.
  { path: 'command-center', element: gated(staffRoles, CommandCenterPage) },
  { path: 'dashboard', element: gated(staffRoles, DashboardPage) },
  { path: 'digital-twin', element: gated(staffRoles, DigitalTwinPage) },
  { path: 'orders', element: gated(staffRoles, OrdersPage) },
  { path: 'orders/:orderId', element: gated(staffRoles, OrderDetailPage) },
  { path: 'kitchen', element: gated(staffRoles, KitchenPage) },
  { path: 'flow', element: gated(staffRoles, FlowPage) },
  { path: 'tables', element: gated(staffRoles, TablesPage) },
  { path: 'menu', element: gated(staffRoles, MenuPage) },
  { path: 'billing', element: gated(staffRoles, BillingPage) },
  { path: 'reports', element: gated(['ADMIN'], ReportsPage) },
  // Notifications feed exists for every authenticated role, but the customer
  // storefront never links to it (the backend feed is ADMIN+STAFF fan-out only).
  { path: 'notifications', element: gated(staffRoles, NotificationsPage) },
  // User management is ADMIN-only (backend: authorize('ADMIN') on /users).
  { path: 'users', element: gated(['ADMIN'], UsersPage) },
];

const customerRoutes: RouteObject[] = [
  {
    path: '/customer',
    element: (
      <RoleGate roles={['CUSTOMER']}>
        <Suspense fallback={<LoadingBlock />}>
          <CustomerLayout />
        </Suspense>
      </RoleGate>
    ),
    children: [
      { index: true, element: <Navigate to="menu" replace /> },
      { path: 'menu', element: lazyPage(CustomerMenuPage) },
      { path: 'reserve', element: lazyPage(CustomerReservePage) },
      { path: 'cart', element: lazyPage(CustomerCartPage) },
      { path: 'orders', element: lazyPage(CustomerOrdersPage) },
      { path: 'orders/:orderId', element: lazyPage(CustomerOrderPage) },
    ],
  },
];

export const router = createBrowserRouter([
  { path: '/login', element: lazyPage(LoginPage) },
  {
    element: <RequireAuth />,
    children: [{ element: <AppShell />, children: staffRoutes }, { path: '/unauthorized', element: <UnauthorizedPage /> }],
  },
  ...customerRoutes,
  { path: '*', element: <NotFoundPage /> },
]);
