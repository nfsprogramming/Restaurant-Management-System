import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { getBill } from '../../api/billing';
import { errorMessage } from '../../api/client';
import { listOrders } from '../../api/orders';
import { payOrder } from '../../api/payments';
import { PAYMENT_METHODS } from '../../api/types';
import type { Order, PaymentMethod } from '../../api/types';
import { useToast } from '../../context/ToastContext';
import { useAsync } from '../../hooks/useAsync';
import { usePolling } from '../../hooks/usePolling';
import { useRealtimeChannel } from '../../realtime/realtime-provider';
import { realtimeBus } from '../../realtime/realtime-events';
import { formatINR } from '../../utils/currency';
import { isTerminal, orderStatus, paymentMethodLabel } from '../../utils/status';
import { Badge, PageHeader, Panel, StatCard } from '../../components/ui/Cards';
import { Button, ErrorState, LoadingBlock, StateBlock } from '../../components/ui/Button';
import { SelectField } from '../../components/ui/Fields';
import { IconBilling, IconCard, IconCheck, IconPrinter, IconRefresh } from '../../components/ui/Icons';

export default function BillingPage() {
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState(searchParams.get('orderId') ?? '');
  const [method, setMethod] = useState<PaymentMethod | null>(null);
  const [paying, setPaying] = useState(false);
  const [receipt, setReceipt] = useState<{ transactionId: string; amount: number; method: string } | null>(null);

  const orders = useAsync(() => listOrders());
  const bill = useAsync(() => getBill(selectedId), selectedId !== '');

  usePolling(() => orders.refetch(), 15000);

  useRealtimeChannel('billing', () => {
    orders.refetch();
    if (selectedId) bill.refetch();
  });
  useRealtimeChannel('orders', () => {
    orders.refetch();
    if (selectedId) bill.refetch();
  });

  const allOrders = useMemo(() => orders.data ?? [], [orders.data]);
  const selected: Order | undefined = useMemo(
    () => allOrders.find((order) => order.orderId === selectedId),
    [allOrders, selectedId],
  );

  const choose = (orderId: string) => {
    setSelectedId(orderId);
    setReceipt(null);
    setMethod(null);
    if (orderId) setSearchParams({ orderId });
    else setSearchParams({});
  };

  const takePayment = async () => {
    if (!selected || !method) return;
    setPaying(true);
    try {
      const response = await payOrder(selected.orderId, method);
      setReceipt({
        transactionId: response.payment.transactionId,
        amount: response.payment.amount,
        method: response.payment.method,
      });
      toast.success(`Payment recorded — ${response.payment.transactionId}`);
      realtimeBus.invalidateMany(['billing', 'orders', 'tables', 'dashboard', 'notifications']);
      orders.refetch();
      bill.refetch();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setPaying(false);
    }
  };

  if (orders.loading) return <LoadingBlock label="Loading orders…" />;
  if (orders.error) return <ErrorState error={orders.error} onRetry={orders.refetch} />;

  const payable = selected ? !isTerminal(selected.status) : false;
  const alreadyPaid = selected ? selected.status === 'COMPLETED' : false;

  return (
    <div className="stack" style={{ gap: 'var(--space-24)' }}>
      <PageHeader
        title="Billing"
        subtitle="Pick an order, review the server-computed bill, then record payment."
        actions={
          <Button variant="secondary" onClick={orders.refetch}>
            <IconRefresh width={16} height={16} />
            Refresh
          </Button>
        }
      />

      <div className="grid-2">
        <div className="stack" style={{ gap: 'var(--space-24)' }}>
          <Panel title="Select order">
            <SelectField
              label="Order"
              value={selectedId}
              onChange={(event) => choose(event.target.value)}
              options={[
                { value: '', label: allOrders.length === 0 ? 'No orders on the server' : 'Choose an order…' },
                ...allOrders.map((order) => {
                  const visual = orderStatus(order.status);
                  return {
                    value: order.orderId,
                    label: `${order.orderId} · Table #${order.tableNumber} · ${visual.label} · ${formatINR(order.total)}`,
                  };
                }),
              ]}
            />

            {!selected && (
              <StateBlock
                icon={<IconBilling width={26} height={26} />}
                title="No order selected"
                description="Select an order above to load its bill. Payment applies GST on the server (5%)."
              />
            )}
          </Panel>

          {selected && (
            <Panel
              title={`Bill · ${selected.orderId}`}
              subtitle="GET /api/v1/orders/:orderId/bill"
              actions={
                <Button size="sm" variant="ghost" onClick={() => window.print()}>
                  <IconPrinter width={14} height={14} /> Print
                </Button>
              }
            >
              {bill.loading && <LoadingBlock label="Loading bill…" />}
              {bill.error ? <ErrorState error={bill.error} onRetry={bill.refetch} /> : null}
              {bill.data && (
                <div className="stack" style={{ gap: 'var(--space-16)' }}>
                  <div>
                    {bill.data.items.map((line, idx) => (
                      <div className="detail-item" key={`${line.foodItem.id ?? idx}-${line.foodItem.name}`}>
                        <span>
                          {line.foodItem.name}
                          <span className="detail-item__qty">× {line.quantity}</span>
                        </span>
                        <strong>{formatINR(line.subtotal)}</strong>
                      </div>
                    ))}
                  </div>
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
                </div>
              )}
            </Panel>
          )}
        </div>

        <div className="stack" style={{ gap: 'var(--space-24)' }}>
          <Panel title="Take payment">
            {!selected ? (
              <p className="text-meta">Select an order to enable payment.</p>
            ) : receipt ? (
              <div className="stack" style={{ gap: 'var(--space-16)' }}>
                <div className="auth-notice" style={{ background: 'var(--color-success-dim)', borderColor: 'rgba(76,175,80,0.35)', color: 'var(--color-success)' }}>
                  <IconCheck width={16} height={16} />
                  <span>Payment recorded successfully.</span>
                </div>
                <div className="bill-summary">
                  <div className="bill-row">
                    <span>Transaction</span>
                    <strong>{receipt.transactionId}</strong>
                  </div>
                  <div className="bill-row">
                    <span>Method</span>
                    <strong>{paymentMethodLabel(receipt.method)}</strong>
                  </div>
                  <div className="bill-row bill-row--total">
                    <span>Amount paid</span>
                    <strong>{formatINR(receipt.amount)}</strong>
                  </div>
                </div>
                <Button variant="secondary" block onClick={() => choose(selected.orderId)}>
                  Take another payment
                </Button>
              </div>
            ) : (
              <div className="stack" style={{ gap: 'var(--space-16)' }}>
                <div className="payment-methods" role="radiogroup" aria-label="Payment method">
                  {PAYMENT_METHODS.map((value) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={method === value}
                      className={`payment-method ${method === value ? 'payment-method--active' : ''}`}
                      onClick={() => setMethod(value)}
                      disabled={!payable}
                    >
                      <IconCard width={18} height={18} />
                      {paymentMethodLabel(value)}
                    </button>
                  ))}
                </div>

                <Button
                  variant="primary"
                  block
                  size="lg"
                  loading={paying}
                  disabled={!payable || !method}
                  onClick={() => void takePayment()}
                >
                  {alreadyPaid
                    ? 'Order already completed'
                    : selected.status === 'CANCELLED'
                      ? 'Cancelled orders cannot be paid'
                      : `Take payment${bill.data ? ` · ${formatINR(bill.data.finalTotal)}` : ''}`}
                </Button>

                <p className="text-meta">
                  The server charges the final amount (subtotal + 5% GST − discount) and marks the order
                  COMPLETED.
                </p>
              </div>
            )}
          </Panel>

          <Panel title="Quick overview">
            <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
              <StatCard
                label="Orders"
                value={String(allOrders.length)}
                meta="Total on server"
              />
              <StatCard
                label="Completed"
                value={String(allOrders.filter((order) => order.status === 'COMPLETED').length)}
                meta="Paid & finished"
                accent="green"
              />
            </div>
          </Panel>

          <Panel title="Recent orders" subtitle="Jump straight to an order">
            <ul className="mini-list">
              {[...allOrders].reverse().slice(0, 6).map((order) => {
                const visual = orderStatus(order.status);
                return (
                  <li key={order.orderId}>
                    <Link className="mini-list__row" to={`/billing?orderId=${order.orderId}`}>
                      <span className="mini-list__main">
                        <strong>{order.orderId}</strong>
                        <span className="text-meta">Table #{order.tableNumber}</span>
                      </span>
                      <span className="mini-list__side">
                        <span className="mini-list__total">{formatINR(order.total)}</span>
                        <Badge tone={visual.tone}>{visual.label}</Badge>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
            {allOrders.length === 0 && <p className="text-meta">No orders yet.</p>}
          </Panel>
        </div>
      </div>
    </div>
  );
}
