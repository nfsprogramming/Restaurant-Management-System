import { listOrders } from '../../api/orders';
import type { Order } from '../../api/types';
import { useAsync } from '../../hooks/useAsync';
import { usePolling } from '../../hooks/usePolling';
import { myOrdersStorage } from '../../utils/storage';
import { formatINR } from '../../utils/currency';
import { orderStatus } from '../../utils/status';
import { Badge, PageHeader, Panel } from '../../components/ui/Cards';
import { Button, ButtonLink, ErrorState, LoadingBlock, StateBlock } from '../../components/ui/Button';
import { IconArrowRight, IconInbox, IconRefresh, IconTrash } from '../../components/ui/Icons';

export default function CustomerOrdersPage() {
  const orders = useAsync(() => listOrders());
  usePolling(() => orders.refetch(), 10000);

  const myIds = myOrdersStorage.read();
  const mine = (orders.data ?? []).filter((order: Order) => myIds.includes(order.orderId));
  const missing = myIds.length - mine.length;

  if (orders.loading) return <LoadingBlock label="Loading your orders…" />;
  if (orders.error) return <ErrorState error={orders.error} onRetry={orders.refetch} />;

  return (
    <div className="stack" style={{ gap: 'var(--space-24)' }}>
      <PageHeader
        title="My orders"
        subtitle="Orders you placed in this browser — live status from the kitchen."
        actions={
          <Button variant="secondary" onClick={orders.refetch}>
            <IconRefresh width={16} height={16} />
            Refresh
          </Button>
        }
      />

      <div className="local-note">
        <span>
          ⓘ History is stored locally in this browser — the API has no “my orders” field, so orders
          placed on another device won't appear here.
        </span>
      </div>

      {mine.length === 0 ? (
        <Panel>
          <StateBlock
            icon={<IconInbox width={26} height={26} />}
            title="No orders yet"
            description="Place your first order from the menu and it will show up here for tracking."
            action={
              <ButtonLink to="/customer/menu" variant="primary">
                Browse menu <IconArrowRight width={16} height={16} />
              </ButtonLink>
            }
          />
        </Panel>
      ) : (
        <div className="stack" style={{ gap: 'var(--space-12)' }}>
          {mine.map((order) => {
            const visual = orderStatus(order.status);
            const itemCount = order.items.reduce((sum, line) => sum + line.quantity, 0);
            return (
              <article className="track-card" key={order.orderId}>
                <div className="track-card__head">
                  <span className="track-card__id">{order.orderId}</span>
                  <Badge tone={visual.tone}>{visual.label}</Badge>
                </div>
                <div className="order-card__meta">
                  <span>Table #{order.tableNumber}</span>
                  <span>{itemCount} item{itemCount === 1 ? '' : 's'}</span>
                  <span>{formatINR(order.total)}</span>
                </div>
                <div className="order-card__actions">
                  <ButtonLink to={`/customer/orders/${order.orderId}`} variant="primary" size="sm">
                    Track order <IconArrowRight width={14} height={14} />
                  </ButtonLink>
                </div>
              </article>
            );
          })}

          {missing > 0 && (
            <p className="muted-note">
              {missing} earlier order{missing === 1 ? '' : 's'} no longer exist on the server (it
              restarts without persistence) and {missing === 1 ? 'was' : 'were'} dropped from this list.
            </p>
          )}

          <div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                myOrdersStorage.clear();
                orders.refetch();
              }}
            >
              <IconTrash width={14} height={14} />
              Clear local history
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
