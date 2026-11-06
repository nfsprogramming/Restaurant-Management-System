import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessage } from '../../api/client';
import { getKitchenOrders } from '../../api/kitchen';
import { setOrderStatus } from '../../api/orders';
import type { Order, OrderStatus } from '../../api/types';
import { isOfflineQueuedError } from '../../offline/errors';
import { useToast } from '../../context/ToastContext';
import { useAsync } from '../../hooks/useAsync';
import { usePolling } from '../../hooks/usePolling';
import { useRealtimeChannel } from '../../realtime/realtime-provider';
import { PredictiveLoadPanel } from '../../components/kitchen/PredictiveLoadPanel';
import { Button, ErrorState, LoadingBlock, StateBlock } from '../../components/ui/Button';
import { PageHeader, Panel } from '../../components/ui/Cards';
import { IconChevronRight, IconInbox, IconPlay, IconRefresh } from '../../components/ui/Icons';
import { formatINR } from '../../utils/currency';
import { ACTION_LABELS, orderStatus } from '../../utils/status';

interface Column {
  id: string;
  title: string;
  statuses: OrderStatus[];
  empty: string;
  actions: OrderStatus[];
}

const COLUMNS: Column[] = [
  { id: 'incoming', title: 'Incoming', statuses: ['PENDING'], empty: 'No incoming orders', actions: ['PREPARING'] },
  { id: 'preparing', title: 'Preparing', statuses: ['PREPARING'], empty: 'Nothing in preparation', actions: ['READY'] },
  { id: 'ready', title: 'Ready to serve', statuses: ['READY'], empty: 'Nothing ready yet', actions: ['SERVED'] },
  { id: 'served', title: 'Served', statuses: ['SERVED'], empty: 'Nothing waiting for bill', actions: ['COMPLETED'] },
];

export default function KitchenPage() {
  const toast = useToast();
  const queue = useAsync(() => getKitchenOrders());
  const [busyId, setBusyId] = useState<string | null>(null);

  usePolling(() => queue.refetch(), 8000);
  useRealtimeChannel('kitchen', () => queue.refetch());
  useRealtimeChannel('orders', () => queue.refetch());

  const activeOrders = useMemo(() => queue.data ?? [], [queue.data]);

  const advance = async (order: Order, next: OrderStatus) => {
    setBusyId(order.orderId);
    try {
      await setOrderStatus(order.orderId, next, order.status);
      toast.success(`${order.orderId} → ${orderStatus(next).label}`);
      queue.refetch();
    } catch (err) {
      if (isOfflineQueuedError(err)) {
        // Captured, not applied: no refetch (the server did not change) — the
        // badge shows the queued depth until sync drains it.
        toast.info(`${order.orderId} → ${orderStatus(next).label} queued — it will sync when the connection returns.`);
      } else {
        toast.error(errorMessage(err));
        // Immediate refetch on transition failure (e.g. 409 stale race)
        queue.refetch();
      }
    } finally {
      setBusyId(null);
    }
  };

  if (queue.loading && !queue.data) return <LoadingBlock label="Loading kitchen queue…" />;
  if (queue.error && !queue.data) return <ErrorState error={queue.error} onRetry={queue.refetch} />;

  return (
    <div className="stack" style={{ gap: 'var(--space-24)' }}>
      <PageHeader
        title="Kitchen display"
        subtitle="Operational ticket queue from GET /api/v1/kitchen/orders — auto-refreshes every 8 seconds."
        actions={
          <Button variant="secondary" onClick={queue.refetch}>
            <IconRefresh width={16} height={16} />
            Refresh
          </Button>
        }
      />

      {/* Novelty 2 — predictive kitchen load alongside the live board */}
      <PredictiveLoadPanel />

      {activeOrders.length === 0 ? (
        <Panel>
          <StateBlock
            icon={<IconInbox width={26} height={26} />}
            title="Kitchen queue is clear"
            description="Active tickets (Pending, Preparing, Ready, Served) appear here as soon as placed."
            action={
              <Link className="link-arrow" to="/orders">
                Open orders <IconChevronRight width={14} height={14} />
              </Link>
            }
          />
        </Panel>
      ) : (
        <div className="kds-columns" style={{ gridTemplateColumns: 'repeat(4, minmax(260px, 1fr))' }}>
          {COLUMNS.map((column) => {
            const tickets = activeOrders.filter((order) => column.statuses.includes(order.status));
            return (
              <section className="kds-col" key={column.id}>
                <header className="kds-col__head">
                  <span>{column.title}</span>
                  <span className="badge" style={{ backgroundColor: 'var(--color-surface-3)' }}>
                    {tickets.length}
                  </span>
                </header>
                <div className="kds-col__body">
                  {tickets.length === 0 && <p className="kds-empty">{column.empty}</p>}
                  {tickets.map((order) => {
                    const next = column.actions[0];
                    return (
                      <article className="kds-card" key={order.orderId}>
                        <div className="kds-card__top">
                          <Link className="kds-card__id link-arrow" to={`/orders/${order.orderId}`}>
                            {order.orderId}
                          </Link>
                          <span className="kds-card__table">Table #{order.tableNumber}</span>
                        </div>
                        <ul className="kds-card__items">
                          {order.items.map((line, idx) => (
                            <li key={`${order.orderId}-${line.foodItem.id ?? idx}`}>
                              <span>{line.foodItem.name}</span>
                              <span className="qty">× {line.quantity}</span>
                            </li>
                          ))}
                        </ul>
                        <div className="bill-row" style={{ marginTop: 'var(--space-8)' }}>
                          <span>Total</span>
                          <strong>{formatINR(order.total)}</strong>
                        </div>
                        {next && (
                          <div className="kds-card__actions" style={{ marginTop: 'var(--space-8)' }}>
                            <Button
                              variant="primary"
                              block
                              size="sm"
                              loading={busyId === order.orderId}
                              onClick={() => void advance(order, next)}
                            >
                              <IconPlay width={14} height={14} />
                              {ACTION_LABELS[next] ?? next}
                            </Button>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
