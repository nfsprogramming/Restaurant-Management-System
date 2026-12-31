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

  const buildReportHtml = () => {
    if (!sales.data) return '';
    const esc = (v: unknown) =>
      String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    const summaryRows = [
      ['Total Revenue', formatINRCompact(sales.data.totalRevenue)],
      ['Total Orders', sales.data.totalOrders],
      ['Completed Orders', sales.data.completedOrders],
      ['Pending Orders', sales.data.pendingOrders],
      ['Cancelled Orders', sales.data.cancelledOrders],
    ]
      .map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`)
      .join('');
    const itemRows = sales.data.topSellingItems.length
      ? sales.data.topSellingItems
          .map((item) => `<tr><td>${esc(item.name)}</td><td style="text-align:right">${esc(item.quantitySold)}</td></tr>`)
          .join('')
      : '<tr><td colspan="2" style="text-align:center;color:#666;padding:16px;">No records to display.</td></tr>';
    const meta = `Generated ${new Date().toLocaleString()} · ${sales.data.topSellingItems.length} ranked item${sales.data.topSellingItems.length === 1 ? '' : 's'}`;
    return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="utf-8" />
<title>Restaurant OS — Sales Report</title>
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->
<style>
  @page { size: A4 landscape; margin: 12mm; }
  @page Section1 { size: 297mm 210mm; mso-page-orientation: landscape; margin: 12mm; }
  div.Section1 { page: Section1; }
  body { font-family: Arial, Helvetica, sans-serif; color: #1f1e1a; margin: 0; padding: 16px; background: #fff; }
  h2 { margin: 0 0 4px 0; font-size: 18px; letter-spacing: 0.01em; }
  h3 { margin: 18px 0 6px 0; font-size: 13px; text-transform: uppercase; letter-spacing: 0.04em; color: #444; }
  .meta { font-size: 11px; color: #57534a; margin: 0 0 12px 0; }
  table { border-collapse: collapse; width: 100%; table-layout: fixed; font-size: 10.5px; }
  th { background: #d4af6a; color: #1f1e1a; font-weight: 700; text-align: left; border: 1px solid #b8934e; padding: 6px 7px; }
  td { border: 1px solid #e5e3dc; padding: 5px 7px; vertical-align: top; word-wrap: break-word; }
  tr:nth-child(even) td { background: #faf9f6; }
  @media print { body { padding: 0; } * { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
</style>
</head>
<body>
<div class="Section1">
  <h2>Restaurant OS — Sales Report</h2>
  <p class="meta">${esc(meta)}</p>
  <h3>Summary</h3>
  <table><thead><tr><th>Metric</th><th>Value</th></tr></thead><tbody>${summaryRows}</tbody></table>
  <h3>Top Selling Items</h3>
  <table><thead><tr><th>Item</th><th style="text-align:right">Qty Sold</th></tr></thead><tbody>${itemRows}</tbody></table>
</div>
</body>
</html>`;
  };

  const exportDoc = () => {
    const html = buildReportHtml();
    if (!html) return;
    const blob = new Blob([`\uFEFF${html}`], { type: 'application/msword;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `sales_report_${new Date().toISOString().slice(0, 10)}.doc`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportPdf = () => {
    const html = buildReportHtml();
    if (!html) return;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const win = window.open(url, '_blank', 'noopener,noreferrer,width=1100,height=720');
    if (!win) {
      URL.revokeObjectURL(url);
      window.print();
      return;
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const csvCell = (value: string | number): string => {
    const raw = String(value);
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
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
      ...sales.data.topSellingItems.map((item) => `${csvCell(item.name)},${item.quantitySold}`),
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
    return <LoadingBlock label="Loading reports…" />;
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
        title="Reports"
        actions={
          <>
            <Button variant="secondary" onClick={exportPdf} disabled={!salesData}>
              Export PDF
            </Button>
            <Button variant="secondary" onClick={exportDoc} disabled={!salesData}>
              Export DOC
            </Button>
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
          label="Revenue"
          value={formatINRCompact(salesData?.totalRevenue ?? stats.data?.totalRevenue ?? 0)}
          meta="Includes 5% GST"
          accent="orange"
        />
        <StatCard
          label="Orders"
          value={formatQty(salesData?.totalOrders ?? allOrders.length)}
        />
        <StatCard
          label="Completed"
          value={formatQty(salesData?.completedOrders ?? 0)}
          accent="green"
        />
        <StatCard
          label="Active"
          value={formatQty(salesData?.pendingOrders ?? 0)}
          accent="red"
        />
      </div>

      <div className="grid-2">
        <Panel title="Top selling items">
          {topSelling.length === 0 ? (
            <StateBlock
              icon={<IconStar width={24} height={24} />}
              title="No sales yet"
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

        <Panel title="Orders by status">
          {statusCounts.length === 0 ? (
            <StateBlock title="No orders yet" />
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
    </div>
  );
}
