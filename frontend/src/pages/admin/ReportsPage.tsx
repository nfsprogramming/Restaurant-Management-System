import { listOrders } from '../../api/orders';
import { getDashboard, getSalesReport } from '../../api/reports';
import { useAsync } from '../../hooks/useAsync';
import { usePolling } from '../../hooks/usePolling';
import { countByStatus } from '../../utils/analytics';
import { formatINRCompact, formatQty } from '../../utils/currency';
import { orderStatus } from '../../utils/status';
import { Button, ErrorState, LoadingBlock, StateBlock } from '../../components/ui/Button';
import { PageHeader, Panel, StatCard } from '../../components/ui/Cards';
import { IconRefresh, IconStar } from '../../components/ui/Icons';

export default function ReportsPage() {
  const stats = useAsync(() => getDashboard());
  const sales = useAsync(() => getSalesReport());
  const orders = useAsync(() => listOrders());

  usePolling(() => {
    stats.refetch();
    sales.refetch();
    orders.refetch();
  }, 30000);

  const refresh = () => {
    stats.refetch();
    sales.refetch();
    orders.refetch();
  };

  const exportCsv = () => {
    if (!sales.data) return;
    const lines: string[] = [
      'Restaurant OS - Sales Report',
      `Exported: ${new Date().toISOString()}`,
      '',
      'Summary Metrics',
      `Total Revenue,${sales.data.totalRevenue}`,
      `Total Orders,${sales.data.totalOrders}`,
      `Completed Orders,${sales.data.completedOrders}`,
      `Pending Orders,${sales.data.pendingOrders}`,
      `Cancelled Orders,${sales.data.cancelledOrders}`,
      '',
      'Top Selling Items (COMPLETED orders only)',
      'Item Name,Quantity Sold',
      ...sales.data.topSellingItems.map((item) => `"${item.name.replace(/"/g, '""')}",${item.quantitySold}`),
    ];

    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `sales_report_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  if ((stats.loading || sales.loading) && !sales.data && !stats.data) {
    return <LoadingBlock label="Fetching authoritative sales report…" />;
  }

  if (sales.error && !sales.data) {
    return <ErrorState error={sales.error} onRetry={refresh} />;
  }

  const salesData = sales.data;
  const allOrders = orders.data ?? [];
  const statusCounts = countByStatus(allOrders);
  const maxCount = Math.max(1, ...statusCounts.map((entry) => entry.count));
  const topSelling = salesData?.topSellingItems ?? [];
  const maxTopSellingQty = Math.max(1, ...topSelling.map((i) => i.quantitySold));

  return (
    <div className="stack" style={{ gap: 'var(--space-24)' }}>
      <PageHeader
        title="Reports & Analytics"
        subtitle="Server-authoritative metrics from GET /api/v1/reports/sales (ADMIN only)."
        actions={
          <>
            <Button variant="secondary" onClick={exportCsv} disabled={!salesData}>
              Export CSV
            </Button>
            <Button variant="secondary" onClick={refresh}>
              <IconRefresh width={16} height={16} />
              Refresh
            </Button>
          </>
        }
      />

      <div className="stat-grid">
        <StatCard
          label="Total revenue"
          value={formatINRCompact(salesData?.totalRevenue ?? stats.data?.totalRevenue ?? 0)}
          meta="Completed orders (5% GST included)"
          accent="orange"
        />
        <StatCard
          label="Total orders"
          value={formatQty(salesData?.totalOrders ?? allOrders.length)}
          meta="All time orders placed"
        />
        <StatCard
          label="Completed"
          value={formatQty(salesData?.completedOrders ?? 0)}
          meta="Paid & served"
          accent="green"
        />
        <StatCard
          label="Pending / Active"
          value={formatQty(salesData?.pendingOrders ?? 0)}
          meta="In flight in the kitchen"
          accent="red"
        />
      </div>

      <div className="grid-2">
        <Panel
          title="Top Selling Items"
          subtitle="Server-authoritative: summed over COMPLETED orders (ReportService)"
        >
          {topSelling.length === 0 ? (
            <StateBlock
              icon={<IconStar width={24} height={24} />}
              title="No items sold yet"
              description="Complete orders to view authoritative sales rankings."
            />
          ) : (
            <div className="bar-list">
              {topSelling.map((item) => (
                <div className="bar-item" key={item.name}>
                  <span className="bar-item__label" title={item.name}>
                    {item.name}
                  </span>
                  <span className="bar-item__track">
                    <span
                      className="bar-item__fill"
                      style={{
                        width: `${Math.round((item.quantitySold / maxTopSellingQty) * 100)}%`,
                      }}
                    />
                  </span>
                  <span className="bar-item__value">{item.quantitySold} sold</span>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Orders by status" subtitle="All current statuses from the database">
          {statusCounts.length === 0 ? (
            <StateBlock title="No orders yet" description="Status distribution appears once orders exist." />
          ) : (
            <div className="bar-list">
              {statusCounts.map((entry) => {
                const visual = orderStatus(entry.status);
                return (
                  <div className="bar-item" key={entry.status}>
                    <span className="bar-item__label">{visual.label}</span>
                    <span className="bar-item__track">
                      <span
                        className="bar-item__fill"
                        style={{ width: `${Math.round((entry.count / maxCount) * 100)}%` }}
                      />
                    </span>
                    <span className="bar-item__value">{entry.count}</span>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      </div>

      <Panel title="Contract & Methodology" subtitle="How report figures are derived">
        <ul className="stack" style={{ gap: 'var(--space-8)', fontSize: 13, color: 'var(--color-slate)' }}>
          <li>
            · Total revenue and top-selling items are computed server-side via <code>GET /api/v1/reports/sales</code> using exact-cents arithmetic over COMPLETED orders.
          </li>
          <li>
            · High-level live counters are synchronized with <code>GET /api/v1/reports/dashboard</code>.
          </li>
          <li>
            · Per backend specification (Phases 10 & 13), orders contain no timestamp columns, so arbitrary date-range filtering is not part of the backend API contract.
          </li>
        </ul>
      </Panel>
    </div>
  );
}
