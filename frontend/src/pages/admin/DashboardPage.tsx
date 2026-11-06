import { Link } from 'react-router-dom';
import { listOrders } from '../../api/orders';
import { getDashboard, getSalesReport } from '../../api/reports';
import { listTables } from '../../api/tables';
import { useAuth } from '../../context/AuthContext';
import { useAsync } from '../../hooks/useAsync';
import { usePolling } from '../../hooks/usePolling';
import { useRealtimeChannel } from '../../realtime/realtime-provider';
import { countByStatus, latestOrders } from '../../utils/analytics';
import { formatINRCompact, formatQty } from '../../utils/currency';
import { isActiveOrder, orderStatus, tableStatus, timeGreeting } from '../../utils/status';
import { PredictiveLoadPanel } from '../../components/kitchen/PredictiveLoadPanel';
import { Button, ErrorState, LoadingBlock, StateBlock } from '../../components/ui/Button';
import { Badge, PageHeader, Panel, StatCard } from '../../components/ui/Cards';
import { IconArrowRight, IconInbox, IconRefresh, IconStar, IconTables } from '../../components/ui/Icons';

export default function DashboardPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';

  const stats = useAsync(() => getDashboard());
  const sales = useAsync(() => getSalesReport(), isAdmin);
  const orders = useAsync(() => listOrders());
  const tables = useAsync(() => listTables());

  const refreshAll = () => {
    stats.refetch();
    if (isAdmin) sales.refetch();
    orders.refetch();
    tables.refetch();
  };

  usePolling(refreshAll, 15000);
  useRealtimeChannel('dashboard', refreshAll);
  useRealtimeChannel('orders', refreshAll);

  if (stats.loading || orders.loading || tables.loading) {
    return <LoadingBlock label="Loading live data…" />;
  }
  if (stats.error) {
    return <ErrorState error={stats.error} onRetry={refreshAll} />;
  }

  const dashboard = stats.data;
  const allOrders = orders.data ?? [];
  const allTables = tables.data ?? [];
  const activeOrders = allOrders.filter((order) => isActiveOrder(order.status));
  const recentActive = latestOrders(activeOrders, 6);
  const statusCounts = countByStatus(allOrders);
  const availableCount = allTables.filter((table) => table.status === 'AVAILABLE').length;
  const topItems = sales.data?.topSellingItems ?? [];

  return (
    <div className="stack" style={{ gap: 'var(--space-24)' }}>
      <PageHeader
        title={`${timeGreeting()}, ${user?.username ?? ''}`}
        subtitle="Live service overview — values come straight from the API."
        actions={
          <Button variant="secondary" onClick={refreshAll}>
            <IconRefresh width={16} height={16} />
            Refresh
          </Button>
        }
      />

      <div className="stat-grid">
        <StatCard
          label="Total revenue"
          value={formatINRCompact(dashboard?.totalRevenue ?? 0)}
          meta="Server-reported, all time"
          accent="orange"
        />
        <StatCard label="Total orders" value={formatQty(dashboard?.totalOrders ?? 0)} meta="Since server start" />
        <StatCard
          label="Active orders"
          value={formatQty(dashboard?.activeOrdersCount ?? activeOrders.length)}
          meta="Pending → Served"
          accent="red"
        />
        <StatCard
          label="Tables available"
          value={`${dashboard?.availableTablesCount ?? availableCount} / ${dashboard?.totalTables ?? allTables.length}`}
          meta="Free seats right now"
          accent="green"
        />
      </div>

      {/* Novelty 2 — predictive kitchen load (server-computed baseline-v1) */}
      <PredictiveLoadPanel />

      <div className="grid-2">
        <Panel
          title="Active orders"
          subtitle="Latest non-terminal orders"
          actions={
            <Link className="link-arrow" to="/orders">
              All orders <IconArrowRight width={14} height={14} />
            </Link>
          }
        >
          {recentActive.length === 0 ? (
            <StateBlock
              icon={<IconInbox width={26} height={26} />}
              title="No active orders"
              description="New orders appear here as soon as they are placed."
            />
          ) : (
            <ul className="mini-list">
              {recentActive.map((order) => {
                const visual = orderStatus(order.status);
                return (
                  <li key={order.orderId}>
                    <Link className="mini-list__row" to={`/orders/${order.orderId}`}>
                      <span className="mini-list__main">
                        <strong>{order.orderId}</strong>
                        <span className="text-meta">
                          Table {order.tableNumber} · {order.items.length} items
                        </span>
                      </span>
                      <span className="mini-list__side">
                        <span className="mini-list__total">{formatINRCompact(order.total)}</span>
                        <Badge tone={visual.tone}>{visual.label}</Badge>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <div className="stack" style={{ gap: 'var(--space-24)' }}>
          {isAdmin ? (
            <Panel title="Top selling items" subtitle="Server-authoritative from GET /api/v1/reports/sales">
              {topItems.length === 0 ? (
                <StateBlock
                  icon={<IconStar width={24} height={24} />}
                  title="No completed orders yet"
                  description="Completed orders automatically rank items here."
                />
              ) : (
                <ul className="rank-list">
                  {topItems.slice(0, 5).map((item, index) => (
                    <li key={item.name}>
                      <span className="rank-list__index">{index + 1}</span>
                      <span className="rank-list__name">{item.name}</span>
                      <span className="rank-list__value">{item.quantitySold} sold</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          ) : null}

          <Panel
            title="Floor snapshot"
            actions={
              <Link className="link-arrow" to="/tables">
                Open <IconArrowRight width={14} height={14} />
              </Link>
            }
          >
            <div className="chip-row">
              <span className="chip">
                <IconTables width={14} height={14} /> {allTables.length} tables
              </span>
              {(['AVAILABLE', 'OCCUPIED', 'RESERVED'] as const).map((status) => {
                const count = allTables.filter((table) => table.status === status).length;
                const visual = tableStatus(status);
                return (
                  <span className="chip" key={status}>
                    <Badge tone={visual.tone}>
                      {visual.label} {count}
                    </Badge>
                  </span>
                );
              })}
            </div>
            {statusCounts.length > 0 && (
              <p className="text-meta" style={{ marginTop: 'var(--space-12)' }}>
                {statusCounts.map((entry) => `${entry.count} ${entry.status.toLowerCase()}`).join(' · ')}
              </p>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
