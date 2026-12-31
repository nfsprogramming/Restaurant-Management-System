import { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import type { Role } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { BrandLogo } from '../ui/BrandLogo';
import { IconChevronLeft, IconChevronRight } from '../ui/Icons';
import { NAV_GROUPS } from './navConfig';

interface SidebarProps {
  collapsed: boolean;
  mobileOpen: boolean;
  onToggleCollapsed: () => void;
  onCloseMobile: () => void;
}

export function Sidebar({ collapsed, mobileOpen, onToggleCollapsed, onCloseMobile }: SidebarProps) {
  const { user } = useAuth();
  const location = useLocation();
  const role: Role = user?.role ?? 'STAFF';
  const groups = NAV_GROUPS[role] ?? [];
  const hideLabels = collapsed && !mobileOpen;
  const navRef = useRef<HTMLElement>(null);
  const [marker, setMarker] = useState<{ top: number; height: number } | null>(null);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const active = nav.querySelector<HTMLElement>('.nav-item--active');
    if (active) {
      setMarker({ top: active.offsetTop, height: active.offsetHeight });
    } else {
      setMarker(null);
    }
  }, [location.pathname, hideLabels, role]);

  return (
    <aside
      className={[
        'sidebar',
        hideLabels ? 'sidebar--collapsed' : '',
        mobileOpen ? 'sidebar--mobile-open' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      aria-label="Primary navigation"
    >
      <div className="sidebar__brand">
        {!hideLabels && (
          <>
            <BrandLogo size={34} />
            <div className="brand-text" style={{ flex: 1 }}>
              <strong>Restaurant OS</strong>
              <span>Management</span>
            </div>
          </>
        )}
        <button
          type="button"
          className="sidebar__toggle"
          onClick={onToggleCollapsed}
          aria-label={hideLabels ? 'Expand sidebar' : 'Collapse sidebar'}
          title={hideLabels ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {hideLabels ? <IconChevronRight width={16} height={16} /> : <IconChevronLeft width={16} height={16} />}
        </button>
      </div>

      <nav className="sidebar__nav" ref={navRef} style={{ position: 'relative' }}>
        {marker && (
          <span
            className="sidebar__liquid-marker"
            aria-hidden="true"
            style={{ transform: `translateY(${marker.top}px)`, height: marker.height }}
          />
        )}
        {groups.map((group) => (
          <div className="sidebar__group" key={group.label}>
            {!hideLabels && <div className="sidebar__group-label">{group.label}</div>}
            {group.items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => `nav-item ${isActive ? 'nav-item--active' : ''}`}
                title={hideLabels ? item.label : undefined}
                onClick={onCloseMobile}
              >
                <span className="nav-item__icon">
                  <item.icon />
                </span>
                {!hideLabels && <span>{item.label}</span>}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
    </aside>
  );
}
