// Navigation model — single source of truth for sidebar + mobile bottom nav.
// Mirrors the backend authorization matrix: every entry maps to endpoints the
// signed-in role may actually call. Reservations/Files/Settings are absent
// because the backend has no such modules.

import type { ComponentType, SVGProps } from 'react';
import type { Role } from '../../api/types';
import {
  IconBell,
  IconBilling,
  IconClock,
  IconCommand,
  IconDashboard,
  IconKitchen,
  IconMenuBook,
  IconOrders,
  IconReports,
  IconTables,
  IconUser,
} from '../ui/Icons';

export interface NavItem {
  to: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

const OPERATIONS_GROUP: NavGroup = {
  label: 'Operations',
  items: [
    // Novelty 10: the Command Center is the operational entry point and reads
    // the same ADMIN+STAFF endpoints it aggregates, so it sits first.
    { to: '/command-center', label: 'Command Center', icon: IconCommand },
    { to: '/dashboard', label: 'Dashboard', icon: IconDashboard },
    { to: '/orders', label: 'Orders', icon: IconOrders },
    { to: '/kitchen', label: 'Kitchen', icon: IconKitchen },
    { to: '/flow', label: 'Order Flow', icon: IconClock },
    { to: '/tables', label: 'Tables', icon: IconTables },
    { to: '/menu', label: 'Menu', icon: IconMenuBook },
    { to: '/billing', label: 'Billing', icon: IconBilling },
  ],
};

const ADMIN_GROUP: NavGroup = {
  label: 'Administration',
  items: [{ to: '/users', label: 'Users & roles', icon: IconUser }],
};

const INSIGHTS_GROUP: NavGroup = {
  label: 'Insights',
  items: [
    { to: '/reports', label: 'Reports', icon: IconReports },
    { to: '/notifications', label: 'Notifications', icon: IconBell },
  ],
};

export const NAV_GROUPS: Record<Role, NavGroup[]> = {
  ADMIN: [OPERATIONS_GROUP, ADMIN_GROUP, INSIGHTS_GROUP],
  STAFF: [OPERATIONS_GROUP, INSIGHTS_GROUP],
  CUSTOMER: [],
};

export const PAGE_TITLES: Record<string, string> = {
  'command-center': 'Command Center',
  dashboard: 'Dashboard',
  orders: 'Orders',
  kitchen: 'Kitchen Display',
  flow: 'Order Flow Intelligence',
  tables: 'Table Map',
  menu: 'Menu Management',
  billing: 'Billing',
  reports: 'Reports',
  notifications: 'Notifications',
  users: 'Users & Roles',
  customer: 'Customer',
};

export function pageTitleFor(pathname: string): string {
  const segment = pathname.split('/')[1] ?? '';
  return PAGE_TITLES[segment] ?? 'Restaurant OS';
}
