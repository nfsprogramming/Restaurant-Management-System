import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { getBill } from '../../api/billing';
import { errorMessage } from '../../api/client';
import { getOrder, setOrderStatus } from '../../api/orders';
import type { OrderStatus } from '../../api/types';
import { isOfflineQueuedError } from '../../offline/errors';
import { useToast } from '../../context/ToastContext';
import { useAsync } from '../../hooks/useAsync';
import { usePolling } from '../../hooks/usePolling';
import { useRealtimeChannel } from '../../realtime/realtime-provider';
import { isApiError } from '../../api/client';
import { Button, ButtonLink, ErrorState, LoadingBlock, StateBlock } from '../../components/ui/Button';
import { PageHeader, Panel, StatCard } from '../../components/ui/Cards';
import {
  IconAlert,
  IconArrowRight,
  IconCard,
  IconChevronRight,
  IconPrinter,
  IconRefresh,
} from '../../components/ui/Icons';
import { BillPrinterModal } from '../../components/billing/BillPrinterModal';
import { ConfirmDialog } from '../../components/ui/Overlays';
import { formatINR } from '../../utils/currency';
import { ACTION_LABELS, isTerminal, nextOrderActions, orderStatus } from '../../utils/status';

const TIMELINE: OrderStatus[] = ['PENDING', 'PREPARING', 'READY', 'SERVED', 'COMPLETED'];

export default function OrderDetailPage() {
  const { orderId = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();

  const orderQuery = useAsync(() => getOrder(orderId));
  const bill = useAsync(() => getBill(orderId));
  const [pendingAction, setPendingAction] = useState<OrderStatus | null>(null);
  const [acting, setActing] = useState(false);
  const [printerOpen, setPrinterOpen] = useState(false);

  usePolling(() => {
    orderQuery.refetch();
    bill.refetch();
  }, 10000);

  useRealtimeChannel('orders', () => {
    orderQuery.refetch();
    bill.refetch();
  });

  const order = orderQuery.data;

  const applyAction = async (next: OrderStatus) => {
    setActing(true);
    try {
      await setOrderStatus(orderId, next, order?.status);
      toast.success(`${orderId} → ${orderStatus(next).label}`);
      setPendingAction(null);
      orderQuery.refetch();
      bill.refetch();
    } catch (err) {
      if (isOfflineQueuedError(err)) {
        setPendingAction(null);
        toast.info(`${orderId} → ${orderStatus(next).label} queued — it will sync when the connection returns.`);
      } else if (isApiError(err) && err.status === 409) {
        toast.error('Order state changed on server. Refreshed to current state.');
        orderQuery.refetch();
        bill.refetch();
      } else {
        toast.error(errorMessage(err));
      }
    } finally {
      setActing(false);
    }
  };

  if (orderQuery.loading && !order) return <LoadingBlock label="Loading order…" />;
  if (orderQuery.error && !order) return <ErrorState error={orderQuery.error} onRetry={orderQuery.refetch} />;

  if (!order) {
    return (
      <StateBlock
        title="Order not found"
        description={`No order with id ${orderId} exists on the server.`}
        action={
          <Button variant="primary" onClick={() => navigate('/orders')}>
            Back to orders
          </Button>
        }
      />
    );
  }

  const visual = orderStatus(order.status);
  const actions = nextOrderActions(order.status);
  const canPay = order.status !== 'COMPLETED' && order.status !== 'CANCELLED';

  return (
    <div className="stack" style={{ gap: 'var(--space-24)' }}>
      <PageHeader
        title={`Order ${order.orderId}`}
        subtitle={`Table #${order.tableNumber} · ${visual.label}`}
        actions={
          <>
            <Button variant="secondary" onClick={() => setPrinterOpen(true)} disabled={!bill.data}>
              <IconPrinter width={16} height={16} />
              Print invoice
            </Button>
            <Button variant="secondary" onClick={() => orderQuery.refetch()}>
              <IconRefresh width={16} height={16} />
              Refresh
            </Button>
            <ButtonLink to="/orders" variant="ghost">
              All orders <IconChevronRight width={14} height={14} />
            </ButtonLink>
          </>
        }
      />

      <div className="timeline" aria-label="Order progress">
        {order.status === 'CANCELLED' ? (
          <div className="timeline__step" data-state="cancelled">
            <span className="timeline__dot" aria-hidden="true" />
            <span className="timeline__label">Cancelled</span>
          </div>
        ) : (
          TIMELINE.map((step) => {
            const currentIndex = TIMELINE.indexOf(order.status);
            const stepIndex = TIMELINE.indexOf(step);
            const state =
              currentIndex === -1
                ? 'pending'
                : stepIndex < currentIndex
                  ? 'done'
                  : stepIndex === currentIndex
                    ? 'current'
                    : 'pending';
            return (
              <div className="timeline__step" data-state={state} key={step}>
                <span className="timeline__dot" aria-hidden="true" />
                <span className="timeline__label">{orderStatus(step).label}</span>
              </div>
            );
          })
        )}
      </div>

      <div className="detail-grid">
        <Panel title="Items" subtitle={`${order.items.length} line${order.items.length === 1 ? '' : 's'}`}>
          {order.items.length === 0 ? (
            <StateBlock title="No items" description="This order has no line items." />
          ) : (
            order.items.map((line) => (
              <div className="detail-item" key={`${line.foodItem.id ?? 'item'}-${line.foodItem.name}`}>
                <span>
                  {line.foodItem.name}
                  <span className="detail-item__qty">× {line.quantity}</span>
                </span>
                <strong>{formatINR(line.subtotal)}</strong>
              </div>
            ))
          )}
        </Panel>

        <div className="stack" style={{ gap: 'var(--space-24)' }}>
          <StatCard label="Order total" value={formatINR(order.total)} accent="orange" />

          <Panel
            title="Actions"
            actions={
              <Link className="link-arrow" to={`/billing?orderId=${order.orderId}`}>
                Billing <IconArrowRight width={14} height={14} />
              </Link>
            }
          >
            {actions.length > 0 ? (
              <div className="stack" style={{ gap: 'var(--space-8)' }}>
                {actions.map((next) => {
                  const cancelling = next === 'CANCELLED';
                  return (
                    <Button
                      key={next}
                      variant={cancelling ? 'danger' : 'primary'}
                      block
                      onClick={() => (cancelling ? setPendingAction(next) : void applyAction(next))}
                    >
                      {ACTION_LABELS[next]}
                    </Button>
                  );
                })}
              </div>
            ) : (
              <p className="text-meta">
                {isTerminal(order.status)
                  ? 'This order is finished — no further transitions.'
                  : 'No actions available.'}
              </p>
            )}

            {canPay && (
              <ButtonLink
                to={`/billing?orderId=${order.orderId}`}
                variant="secondary"
                block
                style={{ marginTop: 'var(--space-12)' }}
              >
                <IconCard width={16} height={16} />
                Proceed to payment
              </ButtonLink>
            )}
          </Panel>

          <Panel title="Bill">
            {bill.loading && <LoadingBlock label="Loading bill…" />}
            {bill.error ? <ErrorState error={bill.error} onRetry={bill.refetch} /> : null}
            {bill.data && (
              <div className="bill-summary">
                <div className="bill-row">
                  <span>Subtotal</span>
                  <strong>{formatINR(bill.data.subtotal)}</strong>
                </div>
                <div className="bill-row">
                  <span>GST (5%)</span>
                  <strong>{formatINR(bill.data.gst)}</strong>
                </div>
                <div className="bill-row">
                  <span>Discount</span>
                  <strong>{formatINR(bill.data.discount)}</strong>
                </div>
                <div className="bill-row bill-row--total">
                  <span>Final total</span>
                  <strong>{formatINR(bill.data.finalTotal)}</strong>
                </div>
              </div>
            )}
          </Panel>
        </div>
      </div>

      <ConfirmDialog
        open={pendingAction !== null}
        title="Cancel this order?"
        message={`Order ${order.orderId} for table #${order.tableNumber} will be marked as cancelled. This cannot be undone.`}
        confirmLabel="Cancel order"
        danger
        loading={acting}
        onConfirm={() => pendingAction && void applyAction(pendingAction)}
        onCancel={() => setPendingAction(null)}
      />

      <BillPrinterModal
        open={printerOpen}
        bill={bill.data}
        meta={{
          tableNumber: order.tableNumber,
          transactionId: order.payment?.transactionId,
          method: order.payment?.method,
          handledBy: order.payment?.handledBy,
        }}
        onClose={() => setPrinterOpen(false)}
      />

      {!isTerminal(order.status) && order.status === 'PENDING' && (
        <div className="auth-notice">
          <IconAlert width={16} height={16} style={{ color: 'var(--color-orange)' }} />
          <span>
            Placed orders move through the kitchen board automatically — check the{' '}
            <Link className="link-arrow" to="/kitchen">
              kitchen display
            </Link>
            .
          </span>
        </div>
      )}
    </div>
  );
}
