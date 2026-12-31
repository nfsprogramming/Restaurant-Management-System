import { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { LoadingBlock } from '../ui/Button';
import { sidebarStorage } from '../../utils/storage';
import { CommandPalette } from './CommandPalette';
import { MobileNav } from './MobileNav';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import { pageTitleFor } from './navConfig';

/** Authenticated application shell: sidebar · topbar · statusbar · content outlet · mobile nav. */
const HINT_KEY = 'rms.searchHintSeen';

function readHintSeen(): boolean {
  try {
    return localStorage.getItem(HINT_KEY) === '1';
  } catch {
    return true;
  }
}

export function AppShell() {
  const { status } = useAuth();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState<boolean>(() => sidebarStorage.read());
  const [mobileOpen, setMobileOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [showSearchHint, setShowSearchHint] = useState<boolean>(() => !readHintSeen());
  const [lastPath, setLastPath] = useState(location.pathname);

  const dismissSearchHint = () => {
    setShowSearchHint(false);
    try {
      localStorage.setItem(HINT_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };

  if (location.pathname !== lastPath) {
    setLastPath(location.pathname);
    if (mobileOpen) setMobileOpen(false);
  }

  useEffect(() => {
    sidebarStorage.write(collapsed);
  }, [collapsed]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        dismissSearchHint();
        setCommandOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (status === 'loading') return <LoadingBlock label="Restoring session…" />;
  if (status === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }

  return (
    <div className={`app-shell ${collapsed ? 'app-shell--collapsed' : ''}`}>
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
        onOpenMobileNav={() => setMobileOpen(true)}
        onOpenSearch={() => {
          dismissSearchHint();
          setCommandOpen(true);
        }}
        showSearchHint={showSearchHint}
        onDismissSearchHint={dismissSearchHint}
      />

      <main className="shell-content">
        <div className="shell-content-inner page-enter" key={location.pathname}>
          <Outlet />
        </div>
      </main>

      <MobileNav />
      <CommandPalette open={commandOpen} onClose={() => setCommandOpen(false)} />
    </div>
  );
}
