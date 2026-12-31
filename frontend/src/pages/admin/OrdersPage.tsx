import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { errorMessage } from '../../api/client';
import { listMenu } from '../../api/menu';
import { createOrder, listOrders } from '../../api/orders';
import { listTables } from '../../api/tables';
import { isOfflineQueuedError } from '../../offline/errors';
import { ORDER_STATUSES } from '../../api/types';
import type { OrderStatus } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useAsync } from '../../hooks/useAsync';
import { useDebounced } from '../../hooks/useDebounced';
import { usePolling } from '../../hooks/usePolling';
import { useRealtimeChannel } from '../../realtime/realtime-provider';
import { formatINR } from '../../utils/currency';
import { orderStatus } from '../../utils/status';
import { Badge, PageHeader, Panel } from '../../components/ui/Cards';
import { Button, ButtonLink, ErrorState, LoadingBlock, StateBlock } from '../../components/ui/Button';
import { SearchInput, SelectField, Tabs } from '../../components/ui/Fields';
import { Modal } from '../../components/ui/Overlays';
import { IconInbox, IconPlus, IconRefresh, IconMinus, IconChevronRight } from '../../components/ui/Icons';

const TABS = ['ALL', ...ORDER_STATUSES] as const;

export default function OrdersPage() {
  const { hasRole } = useAuth();
  const canCreate = hasRole('STAFF');
  const navigate = useNavigate();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const orders = useAsync(() => listOrders());
  const menu = useAsync(() => listMenu());
  const tables = useAsync(() => listTables());

  usePolling(() => orders.refetch(), 15000);
  useRealtimeChannel('orders', () => orders.refetch());

  const tab = searchParams.get('status') ?? 'ALL';
  const search = searchParams.get('q') ?? '';
  const debouncedSearch = useDebounced(search, 200);

  const setTab = (nextTab: string) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (nextTab === 'ALL') next.delete('status');
      else next.set('status', nextTab);
      return next;
    }, { replace: true });
  };

  const setSearch = (nextQ: string) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (!nextQ) next.delete('q');
      else next.set('q', nextQ);
      return next;
    }, { replace: true });
  };

  // create-order drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [tableNumber, setTableNumber] = useState('');
  const [selection, setSelection] = useState<Record<number, number>>({});
  const [submitting, setSubmitting] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const allOrders = useMemo(() => orders.data ?? [], [orders.data]);

  const counts = useMemo(() => {
    const map = new Map<string, number>([['ALL', allOrders.length]]);
    for (const order of allOrders) map.set(order.status, (map.get(order.status) ?? 0) + 1);
    return map;
  }, [allOrders]);

  const filtered = useMemo(() => {
    const query = debouncedSearch.trim().toLowerCase();
    return allOrders
      .filter((order) => tab === 'ALL' || order.status === tab)
      .filter((order) => {
        if (!query) return true;
        return order.orderId.toLowerCase().includes(query) || String(order.tableNumber) === query;
      })
      .reverse();
  }, [allOrders, tab, debouncedSearch]);

  const availableMenu = (menu.data ?? []).filter((item) => item.available);
  const selectedLines = availableMenu.filter((item) => (selection[item.id] ?? 0) > 0);
  const selectedCount = selectedLines.reduce((sum, item) => sum + (selection[item.id] ?? 0), 0);
  const estimate = selectedLines.reduce((sum, item) => sum + item.price * (selection[item.id] ?? 0), 0);

  const setQty = (id: number, qty: number) => {
    setSelection((current) => {
      const next = { ...current };
      if (qty <= 0) delete next[id];
      else next[id] = qty;
      return next;
    });
  };

  const openDrawer = () => {
    setSelection({});
    setTableNumber('');
    setDrawerError(null);
    setDrawerOpen(true);
  };

  const submitOrder = async () => {
    const items = selectedLines.map((item) => ({ foodId: item.id, quantity: selection[item.id] ?? 0 }));
    if (!tableNumber) {
      setDrawerError('Select a table first.');
      return;
    }
    if (items.length === 0) {
      setDrawerError('Add at least one item.');
      return;
    }
    setSubmitting(true);
    setDrawerError(null);
    try {
      const order = await createOrder({ tableNumber: Number(tableNumber), items });
      toast.success(`Order ${order.orderId} created for table ${order.tableNumber}`);
      setDrawerOpen(false);
      orders.refetch();
      tables.refetch();
      navigate(`/orders/${order.orderId}`);
    } catch (err) {
      if (isOfflineQueuedError(err)) {
        // Captured, not created: there is no orderId to navigate to yet, and
        // nothing server-side changed — no refetch, drawer closes.
        toast.info('Order queued — it will be created when the connection returns, then appear in this list.');
        setDrawerOpen(false);
      } else {
        setDrawerError(errorMessage(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  // Gate on "no data yet" — never on `loading`/`error` alone. Background
  // refetches (15s poll + realtime `orders` events) set `loading`/`error`
  // while previous data is retained; replacing the page here would unmount the
  // open create-order drawer, discard the in-progress selection and drop focus
  // to <body> (observed as the intermittent a11y focus-trap failure).
  if (orders.loading && orders.data === null) return <LoadingBlock label="Loading orders…" />;
  if (orders.error && orders.data === null)
    return <ErrorState error={orders.error} onRetry={orders.refetch} />;

  return (
    <div className="stack" style={{ gap: 'var(--space-24)' }}>
      <PageHeader
        title="Orders"
        actions={
          <>
            <Button variant="secondary" onClick={orders.refetch}>
              <IconRefresh width={16} height={16} />
              Refresh
            </Button>
            {canCreate && (
              <Button variant="primary" onClick={openDrawer}>
                <IconPlus width={16} height={16} />
                New order
              </Button>
            )}
          </>
        }
      />

      <div className="toolbar">
        <Tabs
          ariaLabel="Filter orders by status"
          items={TABS.map((id) => ({ id, label: id === 'ALL' ? 'All' : orderStatus(id as OrderStatus).label, count: counts.get(id) ?? 0 }))}
          active={tab}
          onChange={setTab}
        />
        <div className="toolbar__spacer" />
        <SearchInput value={search} onChange={setSearch} placeholder="Search order id or table…" label="Search orders" />
      </div>

      {filtered.length === 0 ? (
        <Panel>
          <StateBlock
            icon={<IconInbox width={26} height={26} />}
            title={search ? 'No orders match your search' : 'No orders yet'}
            description={search ? 'Try a different order id or table number.' : 'Create the first order to get started.'}
            action={
              !search && canCreate ? (
                <Button variant="primary" onClick={openDrawer}>
                  <IconPlus width={16} height={16} />
                  New order
                </Button>
              ) : undefined
            }
          />
        </Panel>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Table</th>
                <th>Items</th>
                <th className="num">Total</th>
                <th>Status</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((order) => {
                const visual = orderStatus(order.status);
                const itemCount = order.items.reduce((sum, line) => sum + line.quantity, 0);
                return (
                  <tr key={order.orderId}>
                    <td>
                      <Link to={`/orders/${order.orderId}`} className="link-arrow">
                        {order.orderId} <IconChevronRight width={13} height={13} />
                      </Link>
                    </td>
                    <td>#{order.tableNumber}</td>
                    <td>{itemCount}</td>
                    <td className="num">{formatINR(order.total)}</td>
                    <td>
                      <Badge tone={visual.tone}>{visual.label}</Badge>
                    </td>
                    <td className="num">
                      <ButtonLink to={`/orders/${order.orderId}`} size="sm" variant="ghost">
                        View
                      </ButtonLink>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="New order"
        subtitle="Select a table and add menu items"
        wide
        footer={
          <>
            <div className="grow" style={{ textAlign: 'left' }}>
              <span className="text-meta">
                {selectedCount > 0 ? `${selectedCount} item${selectedCount === 1 ? '' : 's'} · ` : ''}
                Estimate (before GST): {formatINR(estimate)}
              </span>
            </div>
            <Button variant="ghost" onClick={() => setDrawerOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submitOrder()} loading={submitting}>
              Place order
            </Button>
          </>
        }
      >
        <div className="stack" style={{ gap: 'var(--space-20)' }}>
          {drawerError && (
            <div className="auth-error" role="alert">
              {drawerError}
            </div>
          )}

          <SelectField
            label="Table"
            value={tableNumber}
            onChange={(event) => setTableNumber(event.target.value)}
            options={[
              { value: '', label: tables.loading ? 'Loading tables…' : 'Select an available table' },
              ...(tables.data ?? [])
                .filter((table) => table.status === 'AVAILABLE')
                .map((table) => ({
                  value: String(table.tableNumber),
                  label: `Table #${table.tableNumber} · ${table.capacity} seats (Available)`,
                })),
            ]}
          />

          {menu.loading && <LoadingBlock label="Loading menu…" />}
          {menu.error ? <ErrorState error={menu.error} onRetry={menu.refetch} /> : null}

          {availableMenu.length > 0 && (
            <div className="order-picker-grid">
              {availableMenu.map((item) => {
                const qty = selection[item.id] ?? 0;
                return (
                  <div className="order-picker-item" data-selected={qty > 0 ? 'true' : undefined} key={item.id}>
                    <div className="order-picker-item__info">
                      <strong>{item.name}</strong>
                      <div className="text-meta">
                        {item.category} · {formatINR(item.price)}
                      </div>
                    </div>
                    <div className="stepper">
                      <button type="button" aria-label={`Remove one ${item.name}`} onClick={() => setQty(item.id, qty - 1)} disabled={qty === 0}>
                        <IconMinus width={14} height={14} />
                      </button>
                      <span className="stepper__value" aria-label={`${item.name} quantity`}>
                        {qty}
                      </span>
                      <button type="button" aria-label={`Add one ${item.name}`} onClick={() => setQty(item.id, qty + 1)}>
                        <IconPlus width={14} height={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {availableMenu.length === 0 && !menu.loading && (
            <StateBlock title="No available items" description="The menu is empty or everything is unavailable." />
          )}
        </div>
      </Modal>
    </div>
  );
}
