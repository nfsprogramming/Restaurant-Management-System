import { useState } from 'react';
import { errorMessage, http } from '../../api/client';
import { listReservations } from '../../api/reservations';
import { useAsync } from '../../hooks/useAsync';
import { Button, ErrorState, LoadingBlock } from '../ui/Button';
import { Panel } from '../ui/Cards';

export default function ReservationList({ title, version = 0 }: { title: string; version?: number }) {
  const [cancelled, setCancelled] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const list = useAsync(() => listReservations(), true, [version]);

  const cancel = async (id: number) => {
    setError(null);
    try {
      await http.del(`/reservations/${id}`);
      setCancelled((ids) => [...ids, id]);
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  const rows = (list.data ?? []).filter((r) => !cancelled.includes(r.id));

  return (
    <Panel title={title}>
      {list.loading && list.data === null && <LoadingBlock label="Loading reservations…" />}
      {list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : null}
      {error && <div className="auth-error" role="alert">{error}</div>}
      {list.data && rows.length === 0 && <p>No upcoming reservations.</p>}
      {rows.map((r) => (
        <div className="cart-line" key={r.id}>
          <div>
            Table {r.tableNumber}, {r.guestName}, {r.guests} guests, {new Date(r.startsAt).toLocaleString()}
          </div>
          <Button variant="ghost" onClick={() => void cancel(r.id)}>Cancel booking</Button>
        </div>
      ))}
    </Panel>
  );
}
