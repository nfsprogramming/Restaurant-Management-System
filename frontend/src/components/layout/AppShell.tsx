import { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { LoadingBlock } from '../ui/Button';
import { sidebarStorage } from '../../utils/storage';
import { MobileNav } from './MobileNav';
import { Sidebar } from './Sidebar';
import { StatusBar } from './StatusBar';
import { TopBar } from './TopBar';
import { pageTitleFor } from './navConfig';

/** Authenticated application shell: sidebar · topbar · statusbar · content outlet · mobile nav. */
export function AppShell() {
  const { status } = useAuth();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState<boolean>(() => sidebarStorage.read());
  const [mobileOpen, setMobileOpen] = useState(false);
  const [lastPath, setLastPath] = useState(location.pathname);

  if (location.pathname !== lastPath) {
    setLastPath(location.pathname);
    if (mobileOpen) setMobileOpen(false);
  }

  useEffect(() => {
    sidebarStorage.write(collapsed);
  }, [collapsed]);

  if (status === 'loading') return <LoadingBlock label="Restoring session…" />;
  if (status === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }

  return (
    <div className="app-shell">
      <Sidebar
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        onToggleCollapsed={() => setCollapsed((current) => !current)}
        onCloseMobile={() => setMobileOpen(false)}
      />
      <div
        className={`sidebar__scrim ${mobileOpen ? 'sidebar__scrim--visible' : ''}`}
        onClick={() => setMobileOpen(false)}
        aria-hidden="true"
      />

      <TopBar
        title={pageTitleFor(location.pathname)}
        sidebarCollapsed={collapsed}
        onOpenMobileNav={() => setMobileOpen(true)}
        onToggleSidebar={() => setCollapsed((current) => !current)}
      />
      <StatusBar />

      <main className="shell-content">
        <div className="shell-content-inner">
          <Outlet />
        </div>
      </main>

      <MobileNav />
    </div>
  );
}
