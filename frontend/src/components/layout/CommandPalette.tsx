import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listMenu } from '../../api/menu';
import { listOrders } from '../../api/orders';
import { listTables } from '../../api/tables';
import { listUsers } from '../../api/users';
import type { MenuItem, Order, RestaurantTable, User } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { formatINR } from '../../utils/currency';
import { IconMenuBook, IconOrders, IconSearch, IconTables, IconUser } from '../ui/Icons';
import { NAV_GROUPS } from './navConfig';

interface CommandItem {
  id: string;
  group: 'Pages' | 'Orders' | 'Menu' | 'Tables' | 'Users';
  label: string;
  desc: string;
  to: string;
  icon: React.ReactNode;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  const [orders, setOrders] = useState<Order[]>([]);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [users, setUsers] = useState<User[]>([]);

  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setQuery('');
      setSelectedIdx(0);
    }
  }

  useEffect(() => {
    if (!open || !user) return;
    setTimeout(() => inputRef.current?.focus(), 0);

    let active = true;
    void Promise.allSettled([
      listOrders(),
      listMenu(),
      listTables(),
      user.role === 'ADMIN' ? listUsers({ limit: 50 }) : Promise.resolve({ items: [], page: 1, limit: 50, total: 0 }),
    ]).then(([oRes, mRes, tRes, uRes]) => {
      if (!active) return;
      if (oRes.status === 'fulfilled') setOrders(oRes.value);
      if (mRes.status === 'fulfilled') setMenu(mRes.value);
      if (tRes.status === 'fulfilled') setTables(tRes.value);
      if (uRes.status === 'fulfilled') setUsers(uRes.value.items);
    });
    return () => {
      active = false;
    };
  }, [open, user]);

  const items = useMemo<CommandItem[]>(() => {
    if (!user) return [];
    const pages: CommandItem[] = (NAV_GROUPS[user.role] ?? []).flatMap((group) =>
      group.items.map((item) => ({
        id: `page:${item.to}`,
        group: 'Pages' as const,
        label: item.label,
        desc: group.label,
        to: item.to,
        icon: <item.icon width={16} height={16} />,
      })),
    );
    const orderItems: CommandItem[] = orders.slice(0, 40).map((order) => ({
      id: `order:${order.orderId}`,
      group: 'Orders',
      label: order.orderId,
      desc: `Table #${order.tableNumber} · ${order.status} · ${formatINR(order.total)}`,
      to: `/orders/${order.orderId}`,
      icon: <IconOrders width={16} height={16} />,
    }));
    const menuItems: CommandItem[] = menu.map((item) => ({
      id: `menu:${item.id}`,
      group: 'Menu',
      label: item.name,
      desc: `${item.category} · ${formatINR(item.price)}`,
      to: '/menu',
      icon: <IconMenuBook width={16} height={16} />,
    }));
    const tableItems: CommandItem[] = tables.map((table) => ({
      id: `table:${table.tableNumber}`,
      group: 'Tables',
      label: `Table #${table.tableNumber}`,
      desc: `${table.capacity} seats · ${table.status}`,
      to: '/tables',
      icon: <IconTables width={16} height={16} />,
    }));
    const userItems: CommandItem[] = users.map((u) => ({
      id: `user:${u.id}`,
      group: 'Users',
      label: u.username,
      desc: u.role,
      to: '/users',
      icon: <IconUser width={16} height={16} />,
    }));
    return [...pages, ...orderItems, ...menuItems, ...tableItems, ...userItems];
  }, [user, orders, menu, tables, users]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.filter((i) => i.group === 'Pages');
    return items
      .filter(
        (i) =>
          i.label.toLowerCase().includes(q) ||
          i.desc.toLowerCase().includes(q) ||
          i.group.toLowerCase().includes(q),
      )
      .slice(0, 14);
  }, [items, query]);

  const grouped = useMemo(() => {
    const map = new Map<string, Array<{ item: CommandItem; flatIndex: number }>>();
    filtered.forEach((item, flatIndex) => {
      const list = map.get(item.group) ?? [];
      list.push({ item, flatIndex });
      map.set(item.group, list);
    });
    return [...map.entries()];
  }, [filtered]);

  const choose = (item: CommandItem) => {
    onClose();
    navigate(item.to);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelectedIdx((i) => (filtered.length === 0 ? 0 : (i + 1) % filtered.length));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelectedIdx((i) => (filtered.length === 0 ? 0 : (i - 1 + filtered.length) % filtered.length));
    } else if (event.key === 'Enter' && filtered[selectedIdx]) {
      event.preventDefault();
      choose(filtered[selectedIdx]);
    }
  };

  if (!open) return null;

  return (
    <div className="command" role="dialog" aria-modal="true" aria-label="Global search">
      <div className="command__overlay" onClick={onClose} aria-hidden="true" />
      <div className="command__panel">
        <div className="command__input-row">
          <IconSearch width={18} height={18} />
          <input
            ref={inputRef}
            type="text"
            className="command__input"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelectedIdx(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Search pages, orders, menu items, tables, users…"
            aria-label="Global search"
          />
          <kbd className="command__kbd">ESC</kbd>
        </div>

        <div className="command__list" role="listbox">
          {filtered.length === 0 ? (
            <div className="command__empty">No matches for “{query}”.</div>
          ) : (
            grouped.map(([group, entries]) => (
              <div key={group}>
                <div className="command__group-label">{group}</div>
                {entries.map(({ item, flatIndex }) => (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={flatIndex === selectedIdx}
                    data-selected={flatIndex === selectedIdx ? 'true' : 'false'}
                    className="command__item"
                    style={{ width: '100%', textAlign: 'left' }}
                    onMouseEnter={() => setSelectedIdx(flatIndex)}
                    onClick={() => choose(item)}
                  >
                    <span className="command__item-icon">{item.icon}</span>
                    <span className="command__item-main">
                      <div className="command__item-label">{item.label}</div>
                      <div className="command__item-desc">{item.desc}</div>
                    </span>
                    <span className="command__kbd">↵</span>
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
        <div className="command__footer">
          <span><kbd className="command__kbd">↑↓</kbd> Navigate</span>
          <span><kbd className="command__kbd">↵</kbd> Open</span>
          <span><kbd className="command__kbd">Esc</kbd> Close</span>
        </div>
      </div>
    </div>
  );
}
