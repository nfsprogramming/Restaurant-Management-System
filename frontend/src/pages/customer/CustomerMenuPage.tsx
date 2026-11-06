import { useMemo, useState } from 'react';
import { listMenu } from '../../api/menu';
import { useCart } from '../../context/CartContext';
import { useAsync } from '../../hooks/useAsync';
import { formatINR } from '../../utils/currency';
import { Button, ButtonLink, ErrorState, LoadingBlock, StateBlock } from '../../components/ui/Button';
import { Tabs } from '../../components/ui/Fields';
import { IconArrowRight, IconMinus, IconPlus, IconMenuBook } from '../../components/ui/Icons';

export default function CustomerMenuPage() {
  const menu = useAsync(() => listMenu());
  const cart = useCart();
  const [category, setCategory] = useState('ALL');

  const items = useMemo(() => menu.data ?? [], [menu.data]);
  const categories = useMemo(() => [...new Set(items.map((item) => item.category))].sort(), [items]);
  const visible = items.filter((item) => category === 'ALL' || item.category === category);

  if (menu.loading) return <LoadingBlock label="Loading menu…" />;
  if (menu.error) return <ErrorState error={menu.error} onRetry={menu.refetch} />;

  return (
    <div>
      <div className="cust-hero">
        <h1>Order from the live menu</h1>
        <p>Everything below comes straight from the restaurant's API — availability is real-time.</p>
      </div>

      <div className="toolbar">
        <Tabs
          ariaLabel="Filter by category"
          items={[
            { id: 'ALL', label: 'All', count: items.length },
            ...categories.map((value) => ({
              id: value,
              label: value,
              count: items.filter((item) => item.category === value).length,
            })),
          ]}
          active={category}
          onChange={setCategory}
        />
      </div>

      {visible.length === 0 ? (
        <StateBlock
          icon={<IconMenuBook width={26} height={26} />}
          title="Nothing on the menu right now"
          description="Check back soon — the kitchen updates availability in real time."
        />
      ) : (
        <div className="cust-grid">
          {visible.map((item) => {
            const line = cart.lines.find((entry) => entry.item.id === item.id);
            const qty = line?.quantity ?? 0;
            return (
              <article className="dish-card" key={item.id}>
                <span className="dish-card__cat">{item.category}</span>
                <span className="dish-card__name">{item.name}</span>
                <span className="dish-card__price">{formatINR(item.price)}</span>
                <div className="dish-card__footer">
                  {!item.available ? (
                    <span className="dish-card__unavailable">Currently unavailable</span>
                  ) : qty === 0 ? (
                    <Button variant="primary" size="sm" onClick={() => cart.add(item, 1)}>
                      <IconPlus width={14} height={14} />
                      Add
                    </Button>
                  ) : (
                    <div className="stepper">
                      <button type="button" aria-label={`Remove one ${item.name}`} onClick={() => cart.setQuantity(item.id, qty - 1)}>
                        <IconMinus width={14} height={14} />
                      </button>
                      <span className="stepper__value">{qty}</span>
                      <button type="button" aria-label={`Add one ${item.name}`} onClick={() => cart.add(item, 1)}>
                        <IconPlus width={14} height={14} />
                      </button>
                    </div>
                  )}
                  {item.available && qty > 0 && (
                    <span className="text-meta">{formatINR(item.price * qty)}</span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {cart.count > 0 && (
        <div className="cart-bar">
          <div className="cart-bar__meta">
            <strong>{formatINR(cart.totalEstimate)}</strong>
            <span>
              {cart.count} item{cart.count === 1 ? '' : 's'} · estimate incl. 5% GST
            </span>
          </div>
          <ButtonLink to="/customer/cart" variant="primary" size="lg">
            Review cart <IconArrowRight width={16} height={16} />
          </ButtonLink>
        </div>
      )}
    </div>
  );
}
