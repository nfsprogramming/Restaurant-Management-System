import { lazy, Suspense, useState } from 'react';
import { errorMessage } from '../../api/client';
import { availability, createReservation } from '../../api/reservations';
import type { RestaurantTable } from '../../api/types';
import ReservationList from '../../components/tables/ReservationList';
import { Button, LoadingBlock } from '../../components/ui/Button';
import { PageHeader, Panel } from '../../components/ui/Cards';
import { TextField } from '../../components/ui/Fields';

const TableRoom3D = lazy(() => import('../../components/tables/TableRoom3D'));

export default function CustomerReservePage() {
  const [when, setWhen] = useState('');
  const [tables, setTables] = useState<RestaurantTable[] | null>(null);
  const [table, setTable] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [guests, setGuests] = useState('2');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setMessage('');
    try {
      await action();
    } catch (err) {
      setMessage(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const search = () =>
    run(async () => {
      if (!when) return setMessage('Choose a date and time.');
      setTable(null);
      setTables(await availability(new Date(when).toISOString()));
    });

  const book = () =>
    run(async () => {
      const count = Number(guests);
      if (table === null || !name.trim() || !Number.isInteger(count) || count < 1) {
        return setMessage('Choose a table, then enter a name and the number of guests.');
      }
      const startsAt = new Date(when).toISOString();
      await createReservation({ tableNumber: table, guestName: name.trim(), guests: count, startsAt });
      setTables(await availability(startsAt));
      setVersion((v) => v + 1);
      setMessage(`Table ${table} is reserved for ${new Date(startsAt).toLocaleString()}.`);
      setTable(null);
    });

  return (
    <div className="stack" style={{ gap: 'var(--space-24)' }}>
      <PageHeader title="Reserve a table" subtitle="Pick a time, then choose your table. Each booking lasts two hours." />
      <Panel>
        <div className="stack" style={{ gap: 'var(--space-16)' }}>
          <TextField
            label="Date and time"
            type="datetime-local"
            value={when}
            onChange={(e) => { setWhen(e.target.value); setTables(null); setTable(null); }}
          />
          <Button variant="primary" loading={busy} onClick={() => void search()}>Show tables</Button>
          {tables && (
            <>
              <Suspense fallback={<LoadingBlock label="Preparing the dining room…" />}>
                <TableRoom3D tables={tables} selected={table} onSelect={setTable} />
              </Suspense>
              <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} />
              <TextField label="Guests" type="number" min={1} value={guests} onChange={(e) => setGuests(e.target.value)} />
              <Button variant="primary" loading={busy} onClick={() => void book()}>
                {table === null ? 'Reserve table' : `Reserve table ${table}`}
              </Button>
            </>
          )}
          <div aria-live="polite">{message}</div>
        </div>
      </Panel>
      <ReservationList title="Your reservations" version={version} />
    </div>
  );
}
