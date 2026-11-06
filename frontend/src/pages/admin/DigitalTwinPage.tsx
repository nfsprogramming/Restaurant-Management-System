import { useEffect, useMemo, useState } from 'react';
import { listTables } from '../../api/tables';
import { listOrders } from '../../api/orders';
import { getKitchenOrders } from '../../api/kitchen';
import { getDashboard } from '../../api/reports';
import { listNotifications, getUnreadCount } from '../../api/notifications';
import { useAsync } from '../../hooks/useAsync';
import { usePolling } from '../../hooks/usePolling';
import { useRealtimeChannel } from '../../realtime/realtime-provider';
import { realtimeClient } from '../../realtime/realtime-client';
import type { RealtimeConnectionState } from '../../realtime/realtime-types';
import { tableStatus, orderStatus, isActiveOrder } from '../../utils/status';
import { Button, ErrorState, LoadingBlock } from '../../components/ui/Button';
import { Badge, Panel } from '../../components/ui/Cards';
import { IconTables, IconKitchen, IconOrders, IconBilling } from '../../components/ui/Icons';
import { RealtimeIndicator } from '../../realtime/RealtimeIndicator';
import { TableDetailDrawer } from '../../components/layout/TableDetailDrawer';

const TABLE_LAYOUT = [
  { tableNumber: 1, x: 1, y: 1, rotation: 0 },
  { tableNumber: 2, x: 3, y: 1, rotation: 0 },
  { tableNumber: 3, x: 5, y: 1, rotation: 0 },
  { tableNumber: 4, x: 7, y: 1, rotation: 0 },
  { tableNumber: 5, x: 1, y: 3, rotation: 0 },
  { tableNumber: 6, x: 3, y: 3, rotation: 0 },
  { tableNumber: 7, x: 5, y: 3, rotation: 0 },
  { tableNumber: 8, x: 7, y: 3, rotation: 0 },
  { tableNumber: 9, x: 1, y: 5, rotation: 0 },
  { tableNumber: 10, x: 3, y: 5, rotation: 0 },
];

interface PositionedTable {
  tableNumber: number;
  capacity: number;
  status: 'AVAILABLE' | 'OCCUPIED' | 'RESERVED';
  x: number;
  y: number;
  rotation: number;
}

// Stable identities for the "no data yet" fallbacks: a fresh `?? []` literal
// would hand every render a new array and churn the memo dependencies below.
const EMPTY_TABLES: Awaited<ReturnType<typeof listTables>> = [];
const EMPTY_ORDERS: Awaited<ReturnType<typeof listOrders>> = [];
const EMPTY_KITCHEN: Awaited<ReturnType<typeof getKitchenOrders>> = [];
const EMPTY_NOTIFICATIONS: Awaited<ReturnType<typeof listNotifications>>['items'] = [];

export default function DigitalTwinPage() {
  const [selectedTable, setSelectedTable] = useState<number | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const tables = useAsync(() => listTables());
  const orders = useAsync(() => listOrders());
  const kitchen = useAsync(() => getKitchenOrders());
  const dashboard = useAsync(() => getDashboard());
  const notifications = useAsync(() => listNotifications(1, 5));
  const [unreadCount, setUnreadCount] = useState<number>(0);

  const refreshAll = () => {
    tables.refetch();
    orders.refetch();
    kitchen.refetch();
    dashboard.refetch();
    notifications.refetch();
    getUnreadCount().then((c) => setUnreadCount(c.count)).catch(() => {});
    setLastUpdated(new Date());
  };

  usePolling(refreshAll, 15000);

  useRealtimeChannel('tables', () => {
    tables.refetch();
    orders.refetch();
    dashboard.refetch();
    setLastUpdated(new Date());
  });
  useRealtimeChannel('orders', () => {
    tables.refetch();
    orders.refetch();
    kitchen.refetch();
    dashboard.refetch();
    setLastUpdated(new Date());
  });
  useRealtimeChannel('kitchen', () => {
    kitchen.refetch();
    dashboard.refetch();
    setLastUpdated(new Date());
  });
  useRealtimeChannel('dashboard', () => {
    dashboard.refetch();
    setLastUpdated(new Date());
  });
  useRealtimeChannel('billing', () => {
    orders.refetch();
    dashboard.refetch();
    setLastUpdated(new Date());
  });
  useRealtimeChannel('notifications', () => {
    notifications.refetch();
    getUnreadCount().then((c) => setUnreadCount(c.count)).catch(() => {});
  });

  useEffect(() => {
    getUnreadCount().then((c) => setUnreadCount(c.count)).catch(() => {});
  }, []);

  useEffect(() => {
    // Synchronize freshness with the external socket lifecycle: the listener
    // runs on real connection events (and once on attach), not during render.
    const stampWhenConnected = (state: RealtimeConnectionState) => {
      if (state === 'CONNECTED') setLastUpdated(new Date());
    };
    return realtimeClient.onStateChange(stampWhenConnected);
  }, []);

  const allTables = tables.data ?? EMPTY_TABLES;
  const allOrders = orders.data ?? EMPTY_ORDERS;
  const allKitchen = kitchen.data ?? EMPTY_KITCHEN;
  const allNotifications = notifications.data?.items ?? EMPTY_NOTIFICATIONS;

  const positionedTables = useMemo<PositionedTable[]>(() => {
    return allTables.map((table) => {
      const layout = TABLE_LAYOUT.find((l) => l.tableNumber === table.tableNumber);
      return {
        ...table,
        x: layout?.x ?? 1,
        y: layout?.y ?? 1,
        rotation: layout?.rotation ?? 0,
      };
    });
  }, [allTables]);

  const activeOrders = useMemo(
    () => allOrders.filter((order) => isActiveOrder(order.status)),
    [allOrders],
  );
  const activeOrdersByTable = useMemo(() => {
    const map = new Map<number, typeof allOrders[0][]>();
    activeOrders.forEach((order) => {
      if (!map.has(order.tableNumber)) map.set(order.tableNumber, []);
      map.get(order.tableNumber)!.push(order);
    });
    return map;
  }, [activeOrders]);

  const kitchenByStatus = useMemo(() => {
    const map = new Map<string, typeof allKitchen>();
    ['PENDING', 'PREPARING', 'READY', 'SERVED'].forEach((status) => {
      map.set(status, allKitchen.filter((order) => order.status === status));
    });
    return map;
  }, [allKitchen]);

  const occupiedCount = allTables.filter((t) => t.status === 'OCCUPIED').length;
  const pendingPayment = allOrders.filter((o) => o.status === 'SERVED').length;

  if (tables.loading || orders.loading || kitchen.loading) {
    return <LoadingBlock label="Loading digital twin…" />;
  }
  if (tables.error) {
    return <ErrorState error={tables.error} onRetry={refreshAll} />;
  }

  return (
    <div className="digital-twin">
      {/* Operational Status Header */}
      <header className="digital-twin__header">
        <div className="digital-twin__header-left">
          <h1 className="digital-twin__title">RESTAURANT DIGITAL TWIN</h1>
          <span className="digital-twin__subtitle">Live operational state · Backend-authoritative</span>
        </div>
        <div className="digital-twin__header-center">
          <div className="stat-pills">
            <StatPillComponent label="Tables" value={`${occupiedCount} / ${tables.data?.length ?? 0} occupied`} icon={<IconTables width={14} height={14} />} tone="blue" />
            <StatPillComponent label="Active Orders" value={String(activeOrders.length)} icon={<IconOrders width={14} height={14} />} tone="red" />
            <StatPillComponent label="Kitchen" value={`${kitchen.data?.length ?? 0} tickets`} icon={<IconKitchen width={14} height={14} />} tone="orange" />
            <StatPillComponent label="Payments" value={String(pendingPayment)} icon={<IconBilling width={14} height={14} />} tone="green" />
            <StatPillComponent label="Reservations" value="N/A" icon={<span role="img" aria-hidden="true">📅</span>} tone="muted" />
          </div>
        </div>
        <div className="digital-twin__header-right">
          <RealtimeIndicator />
          <div className="stack" style={{ gap: 'var(--space-8)', alignItems: 'flex-end' }}>
            <div className="text-meta" style={{ fontSize: 'var(--font-size-xs)' }}>
              Last updated: {lastUpdated ? lastUpdated.toLocaleTimeString() : '—'}
            </div>
            <Button variant="secondary" onClick={refreshAll} size="sm">
              <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M23 4v6h-6"/><path d="M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10"/></svg>
              Refresh
            </Button>
          </div>
        </div>
      </header>

      {tables.loading || orders.loading || kitchen.loading ? (
        <LoadingBlock label="Loading digital twin…" />
      ) : (
        <div className="digital-twin__grid">
          {/* Floor Map */}
          <section className="digital-twin__floor-map" aria-label="Restaurant floor map">
            <div className="floor-map__canvas">
              {positionedTables.map((table) => {
                const visual = tableStatus(table.status);
                const tableOrders = activeOrdersByTable.get(table.tableNumber) ?? [];
                const order = tableOrders[0];
                const orderVisual = order ? orderStatus(order.status as 'PENDING' | 'PREPARING' | 'READY' | 'SERVED' | 'COMPLETED' | 'CANCELLED') : null;

                return (
                  <button
                    key={table.tableNumber}
                    type="button"
                    className={`floor-table floor-table--${table.status.toLowerCase()}`}
                    style={{
                      gridColumn: table.x,
                      gridRow: table.y,
                      transform: table.rotation ? `rotate(${table.rotation}deg)` : undefined,
                    } as React.CSSProperties}
                    onClick={() => setSelectedTable(table.tableNumber)}
                    aria-label={`Table ${table.tableNumber}, ${visual.label}, ${table.capacity} seats${order ? `, Order ${order.orderId}` : ''}`}
                  >
                    <span className="floor-table__number">#{table.tableNumber}</span>
                    <span className="floor-table__capacity">{table.capacity} seats</span>
                    <span className={`floor-table__badge badge--${visual.tone}`}>{visual.label}</span>
                    {order && orderVisual && (
                      <span className={`floor-table__order badge--${orderVisual.tone}`}>
                        {order.orderId}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="floor-map__legend">
              {(['AVAILABLE', 'OCCUPIED', 'RESERVED'] as const).map((status) => {
                const visual = tableStatus(status);
                const count = positionedTables.filter((t) => t.status === status).length;
                return (
                  <span key={status} className="floor-legend__item">
                    <span className={`badge badge--${visual.tone} floor-legend__badge`}>{visual.label}</span>
                    <span className="floor-legend__count">{count}</span>
                  </span>
                );
              })}
            </div>
          </section>

          {/* Right Panel: Kitchen + Details */}
          <aside className="digital-twin__sidebar">
            {/* Kitchen Workload */}
            <Panel title="Kitchen Workload" subtitle="Live from GET /api/v1/kitchen/orders">
              <div className="kitchen-workload">
                {(['PENDING', 'PREPARING', 'READY', 'SERVED'] as const).map((status) => {
                  const tickets = kitchenByStatus.get(status) ?? [];
                  const visual = orderStatus(status as 'PENDING' | 'PREPARING' | 'READY' | 'SERVED' | 'COMPLETED' | 'CANCELLED');
                  return (
                    <div key={status} className="kitchen-workload__status">
                      <div className="kitchen-workload__header">
                        <span className="kitchen-workload__label">
                          <Badge tone={visual.tone}>{status}</Badge>
                        </span>
                        <span className="kitchen-workload__count">{tickets.length}</span>
                      </div>
                      <div className="kitchen-workload__bar">
                        <div
                          className="kitchen-workload__fill"
                          style={{ width: `${Math.min(100, (tickets.length / Math.max(1, kitchen.data?.length ?? 1)) * 100)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </Panel>

            {/* Table Detail Drawer */}
            <TableDetailDrawer
              selectedTable={selectedTable}
              onClose={() => setSelectedTable(null)}
              tables={tables.data ?? []}
              activeOrdersByTable={activeOrdersByTable}
            />

            {/* Upcoming Reservations (placeholder) */}
            <Panel title="Upcoming Reservations" subtitle="Reservation system not yet implemented">
              <p className="text-meta" style={{ textAlign: 'center', padding: 'var(--space-24)' }}>
                Reservation system not yet implemented.
              </p>
            </Panel>

            {/* Recent Notifications */}
            <Panel title="Recent Alerts" subtitle={`${unreadCount} unread`}>
              {allNotifications.length === 0 ? (
                <p className="text-meta" style={{ textAlign: 'center', padding: 'var(--space-16)' }}>
                  No recent alerts
                </p>
              ) : (
                <ul className="mini-list">
                  {allNotifications.slice(0, 5).map((notif) => (
                    <li key={notif.id} className={`mini-list__row ${notif.readAt ? '' : 'mini-list__row--unread'}`}>
                      <span className="mini-list__main">
                        <strong>{notif.title}</strong>
                        <span className="text-meta">{notif.message}</span>
                      </span>
                      <span className="mini-list__side">
                        <time className="text-meta" dateTime={notif.createdAt}>
                          {new Date(notif.createdAt).toLocaleTimeString()}
                        </time>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </aside>
        </div>
      )}
    </div>
  );
}

interface PositionedTable {
  tableNumber: number;
  capacity: number;
  status: 'AVAILABLE' | 'OCCUPIED' | 'RESERVED';
  x: number;
  y: number;
  rotation: number;
}

interface StatPillComponentProps {
  label: string;
  value: string;
  icon: React.ReactNode;
  tone: 'blue' | 'red' | 'orange' | 'green' | 'muted';
}

const StatPillComponent: React.FC<StatPillComponentProps> = ({ label, value, icon, tone }) => {
  const tones: Record<string, string> = {
    blue: 'var(--color-info)',
    red: 'var(--color-error)',
    orange: 'var(--color-warning)',
    green: 'var(--color-success)',
    muted: 'var(--color-text-muted)',
  };
  return (
    <div className="stat-pill" style={{ borderColor: tones[tone] }}>
      <div className="stat-pill__icon" style={{ color: tones[tone] }}>{icon}</div>
      <div className="stat-pill__content">
        <span className="stat-pill__label">{label}</span>
        <span className="stat-pill__value" style={{ color: tones[tone] }}>{value}</span>
      </div>
    </div>
  );
}