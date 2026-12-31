import { lazy, Suspense, useState } from 'react';
import { errorMessage } from '../../api/client';
import { listOrders } from '../../api/orders';
import { createTable, deleteTable, listTables, setTableStatus, updateTable } from '../../api/tables';
import { TABLE_STATUSES } from '../../api/types';
import type { TableStatus } from '../../api/types';
import { isOfflineQueuedError } from '../../offline/errors';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useAsync } from '../../hooks/useAsync';
import { usePolling } from '../../hooks/usePolling';
import { useRealtimeChannel } from '../../realtime/realtime-provider';
import { Button, ErrorState, LoadingBlock, StateBlock } from '../../components/ui/Button';
import { Badge, PageHeader, Panel, StatCard } from '../../components/ui/Cards';
import { TextField } from '../../components/ui/Fields';
import { IconPlus, IconRefresh, IconTables, IconTrash } from '../../components/ui/Icons';
import { ConfirmDialog, Drawer, Modal } from '../../components/ui/Overlays';
import { isActiveOrder, tableStatus } from '../../utils/status';

import ReservationList from '../../components/tables/ReservationList';

const TableRoom3D = lazy(() => import('../../components/tables/TableRoom3D'));

export default function TablesPage() {
  const { hasRole } = useAuth();
  const canCreateTable = hasRole('ADMIN');
  const toast = useToast();

  const tables = useAsync(() => listTables());
  const orders = useAsync(() => listOrders());
  const [selectedNumber, setSelectedNumber] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  // Add Table Modal
  const [addOpen, setAddOpen] = useState(false);
  const [newTableNum, setNewTableNum] = useState('');
  const [newCapacity, setNewCapacity] = useState('4');
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  // Edit / Delete Table
  const [editCapacity, setEditCapacity] = useState('');
  const [updatingCap, setUpdatingCap] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);

  usePolling(() => {
    tables.refetch();
    orders.refetch();
  }, 15000);

  useRealtimeChannel('tables', () => {
    tables.refetch();
    orders.refetch();
  });
  useRealtimeChannel('orders', () => {
    tables.refetch();
    orders.refetch();
  });

  const allTables = tables.data ?? [];
  const selected = allTables.find((table) => table.tableNumber === selectedNumber) ?? null;
  const openOrders = (orders.data ?? []).filter(
    (order) => isActiveOrder(order.status) && order.tableNumber === selectedNumber,
  );

  const openTable = (tableNumber: number) => {
    const found = allTables.find((t) => t.tableNumber === tableNumber);
    setEditCapacity(found ? String(found.capacity) : '4');
    setSelectedNumber(tableNumber);
  };

  const handleUpdateCapacity = async () => {
    if (selectedNumber === null) return;
    const capacity = Number(editCapacity);
    if (!Number.isInteger(capacity) || capacity <= 0 || capacity > 100) {
      toast.error('Capacity must be an integer between 1 and 100.');
      return;
    }
    setUpdatingCap(true);
    try {
      await updateTable(selectedNumber, { capacity });
      toast.success(`Table #${selectedNumber} updated to ${capacity} seats`);
      tables.refetch();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setUpdatingCap(false);
    }
  };

  const handleDeleteTable = async () => {
    if (confirmDelete === null) return;
    setDeleting(true);
    try {
      await deleteTable(confirmDelete);
      toast.success(`Table #${confirmDelete} deleted`);
      setConfirmDelete(null);
      setSelectedNumber(null);
      tables.refetch();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  const changeStatus = async (status: TableStatus) => {
    if (selectedNumber === null) return;
    setSaving(true);
    try {
      await setTableStatus(selectedNumber, status, selected?.status);
      toast.success(`Table #${selectedNumber} is now ${tableStatus(status).label.toLowerCase()}`);
      tables.refetch();
      setSelectedNumber(null);
    } catch (err) {
      if (isOfflineQueuedError(err)) {
        toast.info(`Table #${selectedNumber} status change queued — it will sync when the connection returns.`);
        setSelectedNumber(null);
      } else {
        toast.error(errorMessage(err));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCreateTable = async () => {
    const tableNumber = Number(newTableNum);
    const capacity = Number(newCapacity);

    if (!Number.isInteger(tableNumber) || tableNumber <= 0) {
      setAddError('Table number must be a positive integer.');
      return;
    }
    if (!Number.isInteger(capacity) || capacity <= 0) {
      setAddError('Capacity must be a positive integer.');
      return;
    }

    setAdding(true);
    setAddError(null);
    try {
      await createTable({ tableNumber, capacity });
      toast.success(`Table #${tableNumber} (${capacity} seats) added`);
      setAddOpen(false);
      setNewTableNum('');
      setNewCapacity('4');
      tables.refetch();
    } catch (err) {
      setAddError(errorMessage(err));
    } finally {
      setAdding(false);
    }
  };

  // Gate on "no data yet" — never on `loading`/`error` alone: background
  // refetches (poll + realtime `tables`/`orders` events) keep previous data but
  // flip `loading`, and replacing the page would unmount the open table drawer
  // (and its status controls) and drop focus to <body>.
  if (tables.loading && tables.data === null) return <LoadingBlock label="Loading floor…" />;
  if (tables.error && tables.data === null)
    return <ErrorState error={tables.error} onRetry={tables.refetch} />;

  const counts = TABLE_STATUSES.map((status) => ({
    status,
    count: allTables.filter((table) => table.status === status).length,
  }));

  return (
    <div className="stack" style={{ gap: 'var(--space-24)' }}>
      <PageHeader
        title="Table map"
        subtitle="Select a table to update status."
        actions={
          <>
            <Button variant="secondary" onClick={tables.refetch}>
              <IconRefresh width={16} height={16} />
              Refresh
            </Button>
            {canCreateTable && (
              <Button variant="primary" onClick={() => { setAddError(null); setAddOpen(true); }}>
                <IconPlus width={16} height={16} />
                Add table
              </Button>
            )}
          </>
        }
      />

      <div className="stat-grid">
        {counts.map(({ status, count }) => {
          const visual = tableStatus(status);
          return <StatCard key={status} label={visual.label} value={String(count)} />;
        })}
        <StatCard
          label="Open orders"
          value={String((orders.data ?? []).filter((order) => isActiveOrder(order.status)).length)}
          accent="red"
        />
      </div>

      {allTables.length === 0 ? (
        <Panel>
          <StateBlock
            icon={<IconTables width={26} height={26} />}
            title="No tables returned"
            description="The API returned an empty table list."
            action={
              canCreateTable && (
                <Button variant="primary" onClick={() => setAddOpen(true)}>
                  <IconPlus width={16} height={16} />
                  Add table
                </Button>
              )
            }
          />
        </Panel>
      ) : (
        <>
        <Panel title="Floor in 3D">
          <Suspense fallback={<LoadingBlock label="Preparing the floor…" />}>
            <TableRoom3D tables={allTables} selected={selectedNumber} onSelect={openTable} anyStatus />
          </Suspense>
        </Panel>
        <ReservationList title="Upcoming reservations" />
        <div className="table-grid">
          {allTables.map((table) => {
            const visual = tableStatus(table.status);
            return (
              <button
                key={table.tableNumber}
                type="button"
                data-status={table.status}
                className={`table-tile table-tile--${table.status.toLowerCase()}`}
                onClick={() => openTable(table.tableNumber)}
              >
                <span className="table-tile__num">#{table.tableNumber}</span>
                <span className="table-tile__cap">{table.capacity} seats</span>
                <Badge tone={visual.tone}>{visual.label}</Badge>
              </button>
            );
          })}
        </div>
        </>
      )}

      {/* Table details and status change Drawer */}
      <Drawer
        open={selected !== null}
        onClose={() => setSelectedNumber(null)}
        title={selected ? `Table #${selected.tableNumber}` : ''}
        subtitle={selected ? `${selected.capacity} seats · current status ${tableStatus(selected.status).label}` : ''}
      >
        <div className="stack" style={{ gap: 'var(--space-16)' }}>
          <div>
            <div className="sidebar__group-label" style={{ padding: 0 }}>
              Set status
            </div>
            <div className="stack" style={{ gap: 'var(--space-8)' }}>
              {TABLE_STATUSES.map((status) => {
                const visual = tableStatus(status);
                const current = selected?.status === status;
                return (
                  <Button
                    key={status}
                    variant={current ? 'primary' : 'secondary'}
                    block
                    disabled={saving || current}
                    onClick={() => void changeStatus(status)}
                  >
                    Mark as {visual.label}
                  </Button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="sidebar__group-label" style={{ padding: 0 }}>
              Open orders at this table
            </div>
            {openOrders.length === 0 ? (
              <p className="text-meta">No active orders for this table.</p>
            ) : (
              <ul className="mini-list">
                {openOrders.map((order) => (
                  <li key={order.orderId}>
                    <span className="mini-list__row">
                      <span className="mini-list__main">
                        <strong>{order.orderId}</strong>
                        <span className="text-meta">{orderStatusBadge(order.status)}</span>
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {canCreateTable && selected && (
            <div className="stack" style={{ gap: 'var(--space-12)', paddingTop: 'var(--space-16)', borderTop: '1px solid var(--color-border)' }}>
              <div className="sidebar__group-label" style={{ padding: 0 }}>
                Manage table
              </div>
              <div className="row" style={{ alignItems: 'flex-end' }}>
                <div className="grow">
                  <TextField
                    label="Capacity (seats)"
                    type="number"
                    min={1}
                    max={100}
                    value={editCapacity}
                    onChange={(e) => setEditCapacity(e.target.value)}
                  />
                </div>
                <Button variant="secondary" onClick={() => void handleUpdateCapacity()} loading={updatingCap}>
                  Save
                </Button>
              </div>
              <Button variant="danger" block onClick={() => setConfirmDelete(selected.tableNumber)}>
                <IconTrash width={15} height={15} />
                Delete table
              </Button>
            </div>
          )}
        </div>
      </Drawer>

      <ConfirmDialog
        open={confirmDelete !== null}
        title={`Delete table #${confirmDelete}?`}
        message="This removes the table permanently. Tables with active orders or past records cannot be deleted."
        confirmLabel="Delete"
        danger
        loading={deleting}
        onConfirm={() => void handleDeleteTable()}
        onCancel={() => setConfirmDelete(null)}
      />

      {/* Add Table Modal for ADMIN */}
      {canCreateTable && (
        <Modal
          open={addOpen}
          onClose={() => setAddOpen(false)}
          title="Add dining table"
          footer={
            <>
              <Button variant="ghost" onClick={() => setAddOpen(false)} disabled={adding}>
                Cancel
              </Button>
              <Button variant="primary" onClick={() => void handleCreateTable()} loading={adding}>
                Add table
              </Button>
            </>
          }
        >
          <div className="stack" style={{ gap: 'var(--space-16)' }}>
            {addError && (
              <div className="auth-error" role="alert">
                {addError}
              </div>
            )}
            <TextField
              label="Table number"
              type="number"
              min={1}
              value={newTableNum}
              onChange={(e) => setNewTableNum(e.target.value)}
              placeholder="e.g. 11"
            />
            <TextField
              label="Capacity (seats)"
              type="number"
              min={1}
              max={50}
              value={newCapacity}
              onChange={(e) => setNewCapacity(e.target.value)}
              placeholder="4"
            />
          </div>
        </Modal>
      )}
    </div>
  );
}

function orderStatusBadge(status: string): string {
  return status.charAt(0) + status.slice(1).toLowerCase();
}
