import { lazy, Suspense, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage } from '../../api/client';
import { createOrder } from '../../api/orders';
import { listTables } from '../../api/tables';
import { isOfflineQueuedError } from '../../offline/errors';
import { useCart } from '../../context/CartContext';
import { useToast } from '../../context/ToastContext';
import { useAsync } from '../../hooks/useAsync';
import { myOrdersStorage } from '../../utils/storage';
import { formatINR } from '../../utils/currency';
import { PageHeader, Panel } from '../../components/ui/Cards';
import { Button, ButtonLink, ErrorState, LoadingBlock, StateBlock } from '../../components/ui/Button';
import { SelectField } from '../../components/ui/Fields';
import { IconArrowRight, IconCart, IconMinus, IconPlus, IconTrash } from '../../components/ui/Icons';

const TableRoom3D = lazy(() => import('../../components/tables/TableRoom3D'));

export default function CustomerCartPage() {
  const cart = useCart();
  const toast = useToast();
  const navigate = useNavigate();
  const tables = useAsync(() => listTables());

  const [tableNumber, setTableNumber] = useState('');
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const placeOrder = async () => {
    if (cart.lines.length === 0) return;
    if (!tableNumber) {
      setError('Choose the table you are seated at.');
      return;
    }
    setPlacing(true);
    setError(null);
    try {
      const order = await createOrder({
        tableNumber: Number(tableNumber),
        items: cart.lines.map((line) => ({ foodId: line.item.id, quantity: line.quantity })),
      });
      myOrdersStorage.add(order.orderId);
      cart.clear();
      toast.success(`Order ${order.orderId} sent to the kitchen!`);
      navigate(`/customer/orders/${order.orderId}`);
    } catch (err) {
      if (isOfflineQueuedError(err)) {
        cart.clear(); // the queued copy is the order; keeping the cart invites a duplicate
        // Queued: no orderId exists yet, so no navigation and no cart clear —
        // the cart stays as the record of what is pending until sync confirms.
        toast.info('Order queued — it will be sent to the kitchen when the connection returns.');
        setError('Offline: your order is queued and will be sent automatically. Do not order it again.');
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setPlacing(false);
    }
  };

  if (cart.lines.length === 0) {
    return (
      <div className="stack" style={{ gap: 'var(--space-24)' }}>
        <PageHeader title="Your cart" subtitle="Nothing here yet." />
        <Panel>
          <StateBlock
            icon={<IconCart width={26} height={26} />}
            title="Your cart is empty"
            description="Browse the menu and add a few dishes to get started."
            action={
              <ButtonLink to="/customer/menu" variant="primary">
                Browse menu <IconArrowRight width={16} height={16} />
              </ButtonLink>
            }
          />
        </Panel>
      </div>
    );
  }

  return (
    <div className="stack" style={{ gap: 'var(--space-24)' }}>
      <PageHeader
        title="Your cart"
        subtitle={`${cart.count} item${cart.count === 1 ? '' : 's'} — totals are estimates until the server confirms.`}
      />

      <div className="cart-layout">
        <Panel title="Items">
          {cart.lines.map((line) => (
            <div className="cart-line" key={line.item.id}>
              <div className="cart-line__info">
                <div className="cart-line__name">{line.item.name}</div>
                <div className="cart-line__price">{formatINR(line.item.price)} each</div>
              </div>
              <div className="cart-line__right">
                <div className="stepper">
                  <button
                    type="button"
                    aria-label={`Remove one ${line.item.name}`}
                    onClick={() => cart.setQuantity(line.item.id, line.quantity - 1)}
                  >
                    <IconMinus width={14} height={14} />
                  </button>
                  <span className="stepper__value">{line.quantity}</span>
                  <button
                    type="button"
                    aria-label={`Add one ${line.item.name}`}
                    onClick={() => cart.add(line.item, 1)}
                  >
                    <IconPlus width={14} height={14} />
                  </button>
                </div>
                <span className="cart-line__total">{formatINR(line.item.price * line.quantity)}</span>
                <button
                  type="button"
                  className="toast__close"
                  aria-label={`Remove ${line.item.name} from cart`}
                  onClick={() => cart.remove(line.item.id)}
                >
                  <IconTrash width={15} height={15} />
                </button>
              </div>
            </div>
          ))}
        </Panel>

        <div className="stack" style={{ gap: 'var(--space-24)' }}>
          <Panel title="Order summary">
            <div className="bill-summary">
              <div className="bill-row">
                <span>Subtotal</span>
                <strong>{formatINR(cart.subtotal)}</strong>
              </div>
              <div className="bill-row">
                <span>GST estimate (5%)</span>
                <strong>{formatINR(cart.gstEstimate)}</strong>
              </div>
              <div className="bill-row bill-row--total">
                <span>Estimated total</span>
                <strong>{formatINR(cart.totalEstimate)}</strong>
              </div>
            </div>
            <p className="muted-note" style={{ marginTop: 'var(--space-12)' }}>
              The server computes the final bill (fixed 5% GST, no discount) — shown on the order page
              after placing.
            </p>
          </Panel>

          <Panel title="Your table">
            {error && (
              <div className="auth-error" role="alert" style={{ marginBottom: 'var(--space-12)' }}>
                {error}
              </div>
            )}
            {tables.loading && <LoadingBlock label="Loading tables…" />}
            {tables.error ? <ErrorState error={tables.error} onRetry={tables.refetch} /> : null}
            {tables.data && (
              <div className="stack" style={{ gap: 'var(--space-16)' }}>
                <Suspense fallback={<LoadingBlock label="Preparing the dining room…" />}>
                  <TableRoom3D
                    tables={tables.data}
                    selected={tableNumber ? Number(tableNumber) : null}
                    onSelect={(n) => setTableNumber(String(n))}
                  />
                </Suspense>
                <SelectField
                  label="Seated at"
                  value={tableNumber}
                  onChange={(event) => setTableNumber(event.target.value)}
                  options={[
                    { value: '', label: 'Select an available table…' },
                    ...(tables.data ?? [])
                      .filter((table) => table.status === 'AVAILABLE')
                      .map((table) => ({
                        value: String(table.tableNumber),
                        label: `Table #${table.tableNumber} · ${table.capacity} seats (Available)`,
                      })),
                  ]}
                />
                <Button variant="primary" size="lg" block loading={placing} onClick={() => void placeOrder()}>
                  Place order · {formatINR(cart.totalEstimate)} est.
                </Button>
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
