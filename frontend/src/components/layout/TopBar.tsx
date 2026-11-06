import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import type { Role } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../../context/ToastContext';
import { IconButton } from '../ui/Button';
import { SearchInput } from '../ui/Fields';
import { IconBell, IconChevronsCollapse, IconChevronsExpand, IconLogout, IconMenu, IconMoon, IconSun } from '../ui/Icons';
import { NAV_GROUPS, type NavItem } from './navConfig';
import { ApiStatus } from './ApiStatus';

import { RealtimeIndicator } from '../../realtime/RealtimeIndicator';
import { useRealtime } from '../../realtime/realtime-provider';

interface TopBarProps {
  title: string;
  sidebarCollapsed: boolean;
  onOpenMobileNav: () => void;
  onToggleSidebar: () => void;
}

function fuzzyMatch(haystack: string, needle: string): number {
  if (!needle) return 1;
  const h = haystack.toLowerCase();
  const n = needle.toLowerCase();
  if (h.includes(n)) return 0.8 + (1 - needle.length / haystack.length) * 0.2;
  let hi = 0;
  let score = 0;
  let inRow = 0;
  for (const c of n) {
    const idx = h.indexOf(c, hi);
    if (idx === -1) return 0;
    inRow = idx === hi ? inRow + 1 : 0;
    score += 1 + inRow * 0.5;
    hi = idx + 1;
  }
  return score / Math.max(needle.length * 2, 1);
}

function buildRouteIndex(role: Role): Array<NavItem & { group: string }> {
  const groups = NAV_GROUPS[role] ?? [];
  return groups.flatMap((group) =>
    group.items.map((item) => ({ ...item, group: group.label })),
  );
}

export function TopBar({ title, sidebarCollapsed, onOpenMobileNav, onToggleSidebar }: TopBarProps) {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [query, setQuery] = useState('');
  const [lastPath, setLastPath] = useState(location.pathname);
  const { unreadCount } = useRealtime();

  if (location.pathname !== lastPath) {
    setLastPath(location.pathname);
    if (query !== '') setQuery('');
  }

  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const modKey = isMac ? '⌘' : 'Ctrl';

  const routeIndex = useMemo(
    () => (user ? buildRouteIndex(user.role) : []),
    [user],
  );

  const matches = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) return [];
    return routeIndex
      .map((item) => ({ item, score: fuzzyMatch(`${item.label} ${item.group}`, trimmed) }))
      .filter((r) => r.score > 0.15)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .map((r) => r.item);
  }, [routeIndex, query]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && matches.length > 0) {
      event.preventDefault();
      navigate(matches[0].to);
      setQuery('');
    }
  };

  const handleLogout = () => {
    logout();
    toast.info('Signed out');
    navigate('/login', { replace: true });
  };

  return (
    <header className="topbar">
      <div className="topbar__left">
        <IconButton className="topbar__menu-btn" label="Open navigation menu" onClick={onOpenMobileNav}>
          <IconMenu />
        </IconButton>
        <IconButton
          className="topbar__collapse-btn"
          label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={onToggleSidebar}
          style={{ display: 'var(--topbar-collapse-display, inline-flex)' }}
        >
          {sidebarCollapsed ? <IconChevronsExpand width={16} height={16} /> : <IconChevronsCollapse width={16} height={16} />}
        </IconButton>
        <h2 className="topbar__title">{title}</h2>
      </div>

      <div className="topbar__search">
        <SearchInput
          id="topbar-search"
          value={query}
          onChange={setQuery}
          onKeyDown={handleKeyDown}
          placeholder={`Search operations…    ${modKey}K`}
          label="Search menu and pages"
        />
        {query.trim().length > 0 && matches.length > 0 && (
          <div className="topbar__search-results" role="listbox" aria-label="Search results">
            {matches.map((m) => (
              <button
                type="button"
                key={m.to}
                className="topbar__search-item"
                onClick={() => { navigate(m.to); setQuery(''); }}
                onKeyDown={(e) => { if (e.key === 'Enter') { navigate(m.to); setQuery(''); } }}
                role="option"
                tabIndex={0}
              >
                <span className="topbar__search-item-icon"><m.icon width={14} height={14} /></span>
                <span className="topbar__search-item-main">
                  <span className="topbar__search-item-label">{m.label}</span>
                  <span className="topbar__search-item-group">{m.group}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="topbar__right">
        <RealtimeIndicator />
        <ApiStatus />
        <Link to="/notifications" className="bell" aria-label={`Notifications — ${unreadCount} unread`}>
          <IconBell />
          {unreadCount > 0 && <span className="bell__count">{unreadCount > 99 ? '99+' : unreadCount}</span>}
        </Link>
        <IconButton
          label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          onClick={toggleTheme}
          aria-pressed={theme === 'light'}
        >
          {theme === 'dark' ? <IconSun width={16} height={16} /> : <IconMoon width={16} height={16} />}
        </IconButton>
        {user && (
          <div className="user-chip">
            <span className="user-chip__avatar" aria-hidden="true">
              {user.username.charAt(0).toUpperCase()}
            </span>
            <span className="user-chip__meta">
              <span className="user-chip__name">{user.username}</span>
              <span className="user-chip__role">{user.role}</span>
            </span>
          </div>
        )}
        <IconButton label="Sign out" onClick={handleLogout}>
          <IconLogout width={16} height={16} />
        </IconButton>
      </div>
    </header>
  );
}
