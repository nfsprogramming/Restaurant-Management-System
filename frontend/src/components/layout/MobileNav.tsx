import { NavLink } from 'react-router-dom';
import type { Role } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { NAV_GROUPS, type NavItem } from './navConfig';

/**
 * Bottom navigation targets for phones/tablets. A phone cannot fit ten
 * destinations at a comfortable tap size without label collisions, so the
 * bottom bar carries only the core operational loop and the remaining routes
 * stay reachable through the sidebar drawer (hamburger) in the top bar.
 */
const PRIMARY_PATHS = ['/dashboard', '/orders', '/kitchen', '/tables', '/billing'];

/** Fixed bottom navigation for phones/tablets (staff + admin roles). */
export function MobileNav() {
  const { user } = useAuth();
  const role: Role = user?.role ?? 'STAFF';
  const all = (NAV_GROUPS[role] ?? []).flatMap((group) => group.items);
  const primary = PRIMARY_PATHS.map((to) => all.find((item) => item.to === to)).filter(
    (item): item is NavItem => item !== undefined,
  );
  const items = primary.length > 0 ? primary : all;

  return (
    <nav className="mobile-nav" aria-label="Primary navigation">
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          className={({ isActive }) => `mobile-nav__item ${isActive ? 'mobile-nav__item--active' : ''}`}
        >
          <item.icon width={20} height={20} />
          <span>{item.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
