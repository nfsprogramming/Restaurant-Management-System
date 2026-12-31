import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import type { Role } from '../api/types';
import { useAuth } from '../context/AuthContext';
import { LoadingBlock } from '../components/ui/Button';

/** Route element: requires any signed-in user, preserves the attempted location. */
export function RequireAuth() {
  const { status } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <LoadingBlock label="Restoring session…" />;
  if (status === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return <Outlet />;
}

/** Route wrapper: requires one of the given roles, otherwise sends to /unauthorized. */
export function RoleGate({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { status, user } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <LoadingBlock />;
  if (status === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  if (!user || !roles.includes(user.role)) return <Navigate to="/unauthorized" replace />;
  return <>{children}</>;
}

/** '/' entry point — customers go to the storefront, staff/admin to the dashboard. */
export function RoleHome() {
  const { status, user } = useAuth();

  if (status === 'loading') return <LoadingBlock />;
  if (status === 'anonymous') return <Navigate to="/login" replace />;
  if (user?.role === 'CUSTOMER') return <Navigate to="/customer/menu" replace />;
  return <Navigate to="/dashboard" replace />;
}
