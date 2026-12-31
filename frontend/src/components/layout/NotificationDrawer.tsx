import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  deleteNotification,
  listNotifications,
  markAllNotificationsAsRead,
  markNotificationAsRead,
} from '../../api/notifications';
import type { Notification } from '../../api/types';
import { isOfflineQueuedError } from '../../offline/errors';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { Button, IconButton, LoadingBlock, StateBlock } from '../ui/Button';
import { Badge } from '../ui/Cards';
import { Drawer } from '../ui/Overlays';
import { IconBell, IconCheck, IconInbox, IconRefresh, IconTrash } from '../ui/Icons';
import { useRealtime } from '../../realtime/realtime-provider';

export function NotificationDrawer() {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const { unreadCount } = useRealtime();
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyActionId, setBusyActionId] = useState<number | null>(null);

  const loadFeed = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const data = await listNotifications(1, 30);
      setNotifications(data.items);
    } catch {
      // Handled silently or empty state
    } finally {
      setLoading(false);
    }
  }, [user]);

  const handleOpen = () => {
    setOpen(true);
    void loadFeed();
  };

  const handleMarkRead = async (id: number) => {
    setBusyActionId(id);
    try {
      const updated = await markNotificationAsRead(id);
      setNotifications((prev) =>
        prev.map((item) => (item.id === id ? updated : item)),
      );
      toast.success('Notification marked as read');
    } catch (err) {
      if (isOfflineQueuedError(err)) {
        // Queued: the list is left untouched rather than optimistically marked
        // — if the entry is later dropped server-side, the badge would lie.
        toast.info('Mark-read queued — it will sync when the connection returns.');
      } else {
        toast.error('Failed to mark notification as read');
      }
    } finally {
      setBusyActionId(null);
    }
  };

  const handleMarkAllRead = async () => {
    setLoading(true);
    try {
      await markAllNotificationsAsRead();
      setNotifications((prev) =>
        prev.map((item) => ({ ...item, readAt: item.readAt ?? new Date().toISOString() })),
      );
      toast.success('All notifications marked as read');
    } catch (err) {
      if (isOfflineQueuedError(err)) {
        toast.info('Mark-all-read queued — it will sync when the connection returns.');
      } else {
        toast.error('Failed to mark all as read');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id: number) => {
    setBusyActionId(id);
    try {
      await deleteNotification(id);
      setNotifications((prev) => prev.filter((item) => item.id !== id));
      toast.success('Notification deleted');
    } catch {
      toast.error('Failed to delete notification');
    } finally {
      setBusyActionId(null);
    }
  };

  if (!user || user.role === 'CUSTOMER') {
    return null;
  }

  return (
    <>
      <div style={{ position: 'relative' }}>
        <IconButton label="Notifications" onClick={handleOpen}>
          <IconBell />
          {unreadCount > 0 && (
            <span
              style={{
                position: 'absolute',
                top: 2,
                right: 2,
                minWidth: 16,
                height: 16,
                borderRadius: 'var(--radius-pill)',
                backgroundColor: 'var(--color-red)',
                color: '#fff',
                fontSize: 10,
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '0 4px',
                pointerEvents: 'none',
              }}
            >
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </IconButton>
      </div>

      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        title="Notifications"
        subtitle={
          unreadCount > 0
            ? `${unreadCount} unread notification${unreadCount === 1 ? '' : 's'}`
            : 'All caught up'
        }
        footer={
          notifications.length > 0 ? (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleMarkAllRead()}
                disabled={loading || unreadCount === 0}
              >
                <IconCheck width={14} height={14} /> Mark all read
              </Button>
              <div className="grow" />
              <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
                Close
              </Button>
            </>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Close
            </Button>
          )
        }
      >
        <div className="stack" style={{ gap: 'var(--space-12)' }}>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 'var(--space-8)' }}>
            <Button variant="ghost" size="sm" onClick={() => void loadFeed()} disabled={loading}>
              <IconRefresh width={14} height={14} /> Refresh
            </Button>
          </div>

          {loading && <LoadingBlock label="Loading notifications…" />}

          {!loading && notifications.length === 0 && (
            <StateBlock
              icon={<IconInbox width={26} height={26} />}
              title="No notifications"
              description="Real-time order and payment events will appear here."
            />
          )}

          {!loading &&
            notifications.map((n) => {
              const isUnread = n.readAt === null;
              const dateStr = new Date(n.createdAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              });

              return (
                <div
                  key={n.id}
                  style={{
                    padding: 'var(--space-12)',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--color-border)',
                    backgroundColor: isUnread ? 'var(--color-surface-2)' : 'var(--color-surface)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 'var(--space-6)',
                    position: 'relative',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {isUnread && (
                        <span
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            backgroundColor: 'var(--color-orange)',
                            display: 'inline-block',
                          }}
                          aria-label="Unread"
                        />
                      )}
                      <strong style={{ fontSize: 13 }}>{n.title}</strong>
                    </div>
                    <span style={{ fontSize: 11, color: 'var(--color-slate)' }}>{dateStr}</span>
                  </div>

                  <p style={{ fontSize: 12, color: 'var(--color-warm-white)', margin: 0 }}>
                    {n.message}
                  </p>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Badge tone={n.type.includes('PAYMENT') ? 'green' : 'orange'}>
                        {n.type.replace(/_/g, ' ')}
                      </Badge>
                      {n.data && typeof (n.data as { orderId?: string }).orderId === 'string' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setOpen(false);
                            navigate(`/orders/${(n.data as { orderId: string }).orderId}`);
                          }}
                          style={{ fontSize: 11, padding: '2px 8px' }}
                        >
                          View order →
                        </Button>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 4 }}>
                      {n.readAt === null && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void handleMarkRead(n.id)}
                          disabled={busyActionId === n.id}
                          title="Mark as read"
                        >
                          <IconCheck width={13} height={13} />
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void handleDelete(n.id)}
                        disabled={busyActionId === n.id}
                        title="Delete notification"
                      >
                        <IconTrash width={13} height={13} />
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
        </div>
      </Drawer>
    </>
  );
}
