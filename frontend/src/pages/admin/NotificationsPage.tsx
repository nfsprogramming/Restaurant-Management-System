import { useState } from 'react';
import { errorMessage } from '../../api/client';
import { isOfflineQueuedError } from '../../offline/errors';
import {
  clearNotifications,
  deleteNotification,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../api/notifications';
import type { Notification } from '../../api/types';
import { useToast } from '../../context/ToastContext';
import { useAsync } from '../../hooks/useAsync';
import { usePolling } from '../../hooks/usePolling';
import { Badge, PageHeader, Panel } from '../../components/ui/Cards';
import { Button, ButtonLink, ErrorState, LoadingBlock, StateBlock } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Overlays';
import { IconBell, IconCheck, IconRefresh, IconTrash } from '../../components/ui/Icons';

const PAGE_SIZE = 20;

const TYPE_LABELS: Record<string, string> = {
  ORDER_CREATED: 'Order placed',
  ORDER_STATUS_CHANGED: 'Status changed',
  PAYMENT_SUCCESS: 'Payment',
};

function typeLabel(type: string): string {
  return TYPE_LABELS[type] ?? type;
}

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export default function NotificationsPage() {
  const toast = useToast();
  const [page, setPage] = useState(1);
  const feed = useAsync(() => listNotifications(page, PAGE_SIZE), true, [page]);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Notification | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  usePolling(() => feed.refetch(), 15000);

  const items = feed.data?.items ?? [];
  const total = feed.data?.total ?? 0;
  const unread = items.filter((item) => item.readAt === null).length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const markRead = async (item: Notification) => {
    setBusyId(item.id);
    try {
      await markNotificationRead(item.id);
      feed.refetch();
    } catch (err) {
      if (isOfflineQueuedError(err)) {
        toast.info('Mark-read queued — it will sync when the connection returns.');
      } else {
        toast.error(errorMessage(err));
      }
    } finally {
      setBusyId(null);
    }
  };

  const markAll = async () => {
    setMarkingAll(true);
    try {
      const result = await markAllNotificationsRead();
      toast.success(`${result.updated} notification${result.updated === 1 ? '' : 's'} marked read`);
      feed.refetch();
    } catch (err) {
      if (isOfflineQueuedError(err)) {
        toast.info('Mark-all-read queued — it will sync when the connection returns.');
      } else {
        toast.error(errorMessage(err));
      }
    } finally {
      setMarkingAll(false);
    }
  };

  const remove = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deleteNotification(pendingDelete.id);
      setPendingDelete(null);
      feed.refetch();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  const clearAll = async () => {
    setClearing(true);
    try {
      const result = await clearNotifications();
      toast.success(`Cleared ${result.deleted} notification${result.deleted === 1 ? '' : 's'}`);
      setClearOpen(false);
      setPage(1);
      feed.refetch();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setClearing(false);
    }
  };

  if (feed.loading) return <LoadingBlock label="Loading notifications…" />;
  if (feed.error) return <ErrorState error={feed.error} onRetry={feed.refetch} />;

  return (
    <div className="stack" style={{ gap: 'var(--space-24)' }}>
      <PageHeader
        title="Notifications"
        actions={
          <>
            <Button variant="secondary" onClick={feed.refetch}>
              <IconRefresh width={16} height={16} />
              Refresh
            </Button>
            <Button variant="primary" onClick={() => void markAll()} loading={markingAll} disabled={unread === 0}>
              <IconCheck width={16} height={16} />
              Mark all read
            </Button>
            <Button variant="danger" onClick={() => setClearOpen(true)} disabled={total === 0}>
              <IconTrash width={16} height={16} />
              Clear all
            </Button>
          </>
        }
      />

      <Panel
        title="Feed"
        subtitle={`${unread} unread`}
      >
        {items.length === 0 ? (
          <StateBlock
            icon={<IconBell width={26} height={26} />}
            title={page > 1 ? 'Nothing on this page' : 'No notifications yet'}
            description={
              page > 1
                ? 'Go back to an earlier page.'
                : 'Events appear here when orders are placed, statuses change or payments are recorded.'
            }
          />
        ) : (
          <ul className="mini-list">
            {items.map((item) => (
              <li key={item.id}>
                <article className={`mini-list__row ${item.readAt ? '' : 'notif--unread'}`}>
                  <span className="mini-list__main">
                    <strong>
                      {item.readAt ? null : <span className="notif__dot" aria-label="Unread" />}
                      {item.title}
                    </strong>
                    <span className="text-meta">{item.message}</span>
                    <span className="text-meta">
                      {typeLabel(item.type)} · {formatWhen(item.createdAt)}
                    </span>
                  </span>
                  <span className="notif-actions">
                    <span className="notif-actions__badge">
                      {item.readAt ? <Badge tone="slate">Read</Badge> : <Badge tone="orange">Unread</Badge>}
                    </span>
                    {item.data && typeof (item.data as { orderId?: string }).orderId === 'string' ? (
                      <ButtonLink
                        to={`/orders/${(item.data as { orderId: string }).orderId}`}
                        size="sm"
                        variant="secondary"
                      >
                        View order
                      </ButtonLink>
                    ) : (
                      <span />
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={item.readAt !== null}
                      loading={busyId === item.id}
                      onClick={() => void markRead(item)}
                    >
                      <IconCheck width={14} height={14} /> Mark read
                    </Button>
                    <Button size="sm" variant="ghost" className="btn-delete" onClick={() => setPendingDelete(item)}>
                      <IconTrash width={14} height={14} /> Delete
                    </Button>
                  </span>
                </article>
              </li>
            ))}
          </ul>
        )}

        {totalPages > 1 && (
          <div className="row-between" style={{ marginTop: 'var(--space-16)' }}>
            <Button variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              Previous
            </Button>
            <span className="text-meta">
              Page {page} / {totalPages}
            </span>
            <Button variant="secondary" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
              Next
            </Button>
          </div>
        )}
      </Panel>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete notification?"
        message={`“${pendingDelete?.title}” will be removed from your feed. This cannot be undone.`}
        confirmLabel="Delete"
        danger
        loading={deleting}
        onConfirm={() => void remove()}
        onCancel={() => setPendingDelete(null)}
      />

      <ConfirmDialog
        open={clearOpen}
        title="Clear all notifications?"
        message={`All ${total} notification${total === 1 ? '' : 's'} will be permanently deleted from your feed.`}
        confirmLabel="Clear all"
        danger
        loading={clearing}
        onConfirm={() => void clearAll()}
        onCancel={() => setClearOpen(false)}
      />
    </div>
  );
}
