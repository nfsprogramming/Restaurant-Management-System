import { NavLink } from 'react-router-dom';
import type { Role } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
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
  const role: Role = user?.role ?? 'STAFF';
  const groups = NAV_GROUPS[role] ?? [];
  const hideLabels = collapsed && !mobileOpen;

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
        <div className="brand-mark" aria-hidden="true">
          R
        </div>
        {!hideLabels && (
          <div className="brand-text">
            <strong>Restaurant OS</strong>
            <span>Operations</span>
          </div>
        )}
      </div>

      <nav className="sidebar__nav">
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

      <div className="sidebar__footer">
        <button
          type="button"
          className="collapse-btn"
          onClick={onToggleCollapsed}
          aria-label={hideLabels ? 'Expand sidebar' : 'Collapse sidebar'}
          title={hideLabels ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {hideLabels
            ? <IconChevronRight width={16} height={16} />
            : <IconChevronLeft width={16} height={16} />}
          {!hideLabels && <span>Collapse sidebar</span>}
        </button>
      </div>
    </aside>
  );
}
