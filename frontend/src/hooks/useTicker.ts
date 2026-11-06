import { useEffect, useState } from 'react';

/**
 * Re-renders on an interval so live stage timers (Novelty 3 §17) tick without
 * refetching. The timer VALUE is always computed at render from the server's
 * authoritative stage-start timestamp — the ticker only advances the clock,
 * it never owns state, so a stale connection can never fabricate progress.
 */
export function useTicker(intervalMs = 1000, enabled = true): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!enabled || intervalMs <= 0) return;
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs, enabled]);

  return now;
}
