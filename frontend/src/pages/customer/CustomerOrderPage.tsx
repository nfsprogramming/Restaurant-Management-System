import { Link, useParams } from 'react-router-dom';
import { getOrder } from '../../api/orders';
import type { OrderStatus } from '../../api/types';
import { useAsync } from '../../hooks/useAsync';
import { usePolling } from '../../hooks/usePolling';
import { formatINR } from '../../utils/currency';
import { orderStatus } from '../../utils/status';
import { myOrdersStorage } from '../../utils/storage';
import { Button, ButtonLink, ErrorState, LoadingBlock, StateBlock } from '../../components/ui/Button';
import { Badge, PageHeader, Panel, StatCard } from '../../components/ui/Cards';
import { IconArrowRight, IconRefresh } from '../../components/ui/Icons';

const TIMELINE: OrderStatus[] = ['PENDING', 'PREPARING', 'READY', 'SERVED', 'COMPLETED'];

export default function CustomerOrderPage() {
  const { orderId = '' } = useParams();

  const orderQuery = useAsync(() => getOrder(orderId));

  usePolling(() => {
    orderQuery.refetch();
  }, 8000);

  const order = orderQuery.data;
  const isMine = myOrdersStorage.read().includes(orderId);

  if (orderQuery.loading && !order) return <LoadingBlock label="Loading your order…" />;
  if (orderQuery.error && !order) return <ErrorState error={orderQuery.error} onRetry={orderQuery.refetch} />;

  if (!order) {
    return (
      <StateBlock
        title="Order not found"
        description={`Order ${orderId} is not on the server.`}
        action={
          <ButtonLink to="/customer/orders" variant="primary">
            Back to my orders
          </ButtonLink>
        }
      />
    );
  }

  const visual = orderStatus(order.status);
  const currentIndex = TIMELINE.indexOf(order.status);

  return (
    <div className="stack" style={{ gap: 'var(--space-24)' }}>
      <PageHeader
        title={`Order ${order.orderId}`}
        subtitle={`Table #${order.tableNumber} · ${visual.label}`}
        actions={
          <Button variant="secondary" onClick={() => orderQuery.refetch()}>
            <IconRefresh width={16} height={16} />
            Refresh
          </Button>
        }
      />

      <div className="track-card">
        <div className="track-card__head">
          <span className="track-card__id">Live status</span>
          <Badge tone={visual.tone}>{visual.label}</Badge>
        </div>

        <div className="timeline" aria-label="Order progress">
          {order.status === 'CANCELLED' ? (
            <span className="timeline__step timeline__step--cancelled">Cancelled — please speak with staff</span>
          ) : (
            TIMELINE.map((step, index) => {
              const state =
                currentIndex === -1
                  ? ''
                  : index < currentIndex
                    ? 'timeline__step--done'
                    : index === currentIndex
                      ? 'timeline__step--current'
                      : '';
              return (
                <span className={`timeline__step ${state}`} key={step}>
                  {orderStatus(step).label}
                </span>
              );
            })
          )}
        </div>

        {!isMine && (
          <div className="local-note">
            <span>ⓘ This order wasn't placed from this browser — viewing via direct link.</span>
          </div>
        )}
      </div>

      <div className="detail-grid">
        <Panel title="Your items">
          {order.items.map((line, idx) => (
            <div className="detail-item" key={`${line.foodItem.id ?? idx}-${line.foodItem.name}`}>
              <span>
                {line.foodItem.name}
                <span className="detail-item__qty">× {line.quantity}</span>
              </span>
              <strong>{formatINR(line.subtotal)}</strong>
            </div>
          ))}
        </Panel>

        <div className="stack" style={{ gap: 'var(--space-24)' }}>
          <StatCard
            label="Order subtotal"
            value={formatINR(order.total)}
            meta="Items total (excl. 5% GST calculated at payment)"
            accent="orange"
          />

          <Panel title="Settlement" subtitle="Pay at counter with staff">
            <div className="bill-summary">
              <div className="bill-row">
                <span>Items total</span>
                <strong>{formatINR(order.total)}</strong>
              </div>
              <div className="bill-row">
                <span>GST (5% applied at counter)</span>
                <strong>{formatINR(Math.round(order.total * 0.05 * 100) / 100)}</strong>
              </div>
              <div className="bill-row bill-row--total">
                <span>Est. total</span>
                <strong>{formatINR(Math.round(order.total * 1.05 * 100) / 100)}</strong>
              </div>
            </div>
            <p className="muted-note" style={{ marginTop: 'var(--space-12)' }}>
              Bills and payments are processed at the counter by restaurant staff.
            </p>
          </Panel>

          <Link className="link-arrow" to="/customer/menu">
            Order more <IconArrowRight width={14} height={14} />
          </Link>
        </div>
      </div>
    </div>
  );
}
