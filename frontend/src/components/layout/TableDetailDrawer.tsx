import { useState } from 'react';
import { errorMessage } from '../../api/client';
import { setTableStatus } from '../../api/tables';
import type { TableStatus, OrderStatus } from '../../api/types';
import { isOfflineQueuedError } from '../../offline/errors';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { Badge } from '../../components/ui/Cards';
import { Drawer } from '../ui/Overlays';
import { formatINR } from '../../utils/currency';
import { tableStatus, orderStatus } from '../../utils/status';
import { SmartAllocationPanel } from '../allocation/SmartAllocationPanel';

interface TableDetailDrawerProps {
  selectedTable: number | null;
  onClose: () => void;
  tables: { tableNumber: number; capacity: number; status: TableStatus }[];
  activeOrdersByTable: Map<number, { orderId: string; tableNumber: number; status: OrderStatus; total: number; items: { foodItem: { id: number | null; name: string; category: string; price: number; available: boolean }; quantity: number; subtotal: number }[] }[]>;
}

export function TableDetailDrawer({ selectedTable, onClose, tables, activeOrdersByTable }: TableDetailDrawerProps) {
  const { hasRole } = useAuth();
  const canChangeStatus = hasRole('ADMIN') || hasRole('STAFF');
  const toast = useToast();
  const [saving, setSaving] = useState(false);

  const table = selectedTable ? tables.find((t) => t.tableNumber === selectedTable) : null;
  const tableOrders = selectedTable ? activeOrdersByTable.get(selectedTable) ?? [] : [];
  const visual = table ? tableStatus(table.status) : null;

  if (!table) return null;

  const changeStatus = async (status: TableStatus) => {
    if (selectedTable === null || !canChangeStatus) return;
    setSaving(true);
    try {
      await setTableStatus(selectedTable, status, table.status);
      toast.success(`Table #${selectedTable} is now ${tableStatus(status).label.toLowerCase()}`);
      onClose();
    } catch (err) {
      if (isOfflineQueuedError(err)) {
        toast.info(`Table #${selectedTable} status change queued — it will sync when the connection returns.`);
        onClose();
      } else {
        toast.error(errorMessage(err));
      }
    } finally {
      setSaving(false);
    }
  };

  if (!table) return null;

  return (
    <Drawer open={selectedTable !== null} onClose={onClose} title={`Table #${table.tableNumber}`} subtitle={`${table.capacity} seats · ${visual?.label}`}>
      <div className="stack" style={{ gap: 'var(--space-24)' }}>
        {/* Status Controls */}
        {canChangeStatus && (
          <div>
            <div className="sidebar__group-label" style={{ padding: 0 }}>Set status</div>
            <div className="stack" style={{ gap: 'var(--space-8)' }}>
              {(['AVAILABLE', 'OCCUPIED', 'RESERVED'] as const).map((status) => {
                const visual = tableStatus(status);
                const current = table?.status === status;
                return (
                  <button
                    key={status}
                    type="button"
                    className={`sidebar__status-btn sidebar__status-btn--${status.toLowerCase()} ${current ? 'active' : ''}`}
                    onClick={() => void changeStatus(status)}
                    disabled={saving || current}
                  >
                    <span className={`sidebar__status-badge badge--${visual.tone}`}>{visual.label}</span>
                    <span>Mark as {visual.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Active Orders at Table */}
        <div>
          <div className="sidebar__group-label" style={{ padding: 0 }}>Active orders at this table</div>
          {tableOrders.length === 0 ? (
            <p className="text-meta" style={{ padding: 'var(--space-16)' }}>No active orders for this table.</p>
          ) : (
            <ul className="mini-list">
              {tableOrders.map((order) => {
                const visual = orderStatus(order.status);
                return (
                  <li key={order.orderId}>
                    <div className="mini-list__row">
                      <div className="mini-list__main">
                        <strong>{order.orderId}</strong>
                        <Badge tone={visual.tone}>{visual.label}</Badge>
                      </div>
                      <div className="mini-list__side">
                        <span className="mini-list__total">{formatINR(order.total)}</span>
                      </div>
                    </div>
                    <ul className="order-items-list">
                      {order.items.map((line, idx) => (
                        <li key={`${order.orderId}-${line.foodItem.id ?? idx}`} className="order-item-line">
                          <span>{line.foodItem.name}</span>
                          <span className="qty">× {line.quantity}</span>
                          <span className="subtotal">{formatINR(line.subtotal)}</span>
                        </li>
                      ))}
                    </ul>
                  </li>
                );
              })}
            </ul>
          )}

          {/* Order Flow Visualization */}
          {tableOrders.length > 0 && (
            <OrderFlowVisualization orders={tableOrders} />
          )}
        </div>

        {/* Novelty 4 — Smart allocation for the selected table. Advisory only:
            confirming a table still happens through the existing status/order
            endpoints, which re-validate authoritatively. */}
        <SmartAllocationPanel focusedTableNumber={selectedTable} />
      </div>
    </Drawer>
  );
}

interface OrderFlowVisualizationProps {
  orders: { orderId: string; tableNumber: number; status: OrderStatus; total: number; items: { foodItem: { id: number | null; name: string; category: string; price: number; available: boolean }; quantity: number; subtotal: number }[] }[];
}

export function OrderFlowVisualization({ orders }: OrderFlowVisualizationProps) {
  const statusFlow = ['PENDING', 'PREPARING', 'READY', 'SERVED', 'COMPLETED', 'CANCELLED'] as const;
  const primaryOrder = orders[0];

  return (
    <div className="order-flow">
      <div className="sidebar__group-label" style={{ padding: 0 }}>Order flow</div>
      <div className="order-flow__track">
        {(['PENDING', 'PREPARING', 'READY', 'SERVED', 'COMPLETED', 'CANCELLED'] as const).map((status, index) => {
          const visual = orderStatus(status);
          const isCurrent = primaryOrder?.status === status;
          const isPassed = primaryOrder && statusFlow.indexOf(primaryOrder.status) > index;
          const isFuture = primaryOrder && statusFlow.indexOf(primaryOrder.status) < index;

          return (
            <div key={status} className={`order-flow__step ${isCurrent ? 'current' : ''} ${isPassed ? 'passed' : ''} ${isFuture ? 'future' : ''}`}>
              <div className="order-flow__node" style={{ backgroundColor: isCurrent ? `var(--color-${visual.tone})` : isPassed ? 'var(--color-success)' : 'var(--color-border)' }} />
              <span className={`order-flow__label ${isCurrent ? 'current' : ''}`}>{status}</span>
              {index < (['PENDING', 'PREPARING', 'READY', 'SERVED', 'COMPLETED', 'CANCELLED'] as const).length - 1 && <div className="order-flow__connector" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}