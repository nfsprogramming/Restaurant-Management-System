import { useCallback, useEffect, useRef, useState } from 'react';

export interface AsyncResult<T> {
  data: T | null;
  loading: boolean;
  error: unknown;
  refetch: () => void;
  setData: (updater: T | ((current: T | null) => T)) => void;
}

/**
 * Generic fetch hook: keeps previous data while refetching, exposes error for
 * error-state UI. The loader is read from a ref so callers can pass fresh
 * closures without retriggering the effect. Pass `deps` (like useEffect deps)
 * when the loader depends on state — e.g. server pagination pages or filters.
 */
export function useAsync<T>(
  loader: () => Promise<T>,
  enabled = true,
  deps: ReadonlyArray<unknown> = [],
): AsyncResult<T> {
  const [data, setDataState] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [nonce, setNonce] = useState(0);
  const loaderRef = useRef(loader);
  const hasDataRef = useRef(false);

  useEffect(() => {
    loaderRef.current = loader;
  });

  const refetch = useCallback(() => setNonce((value) => value + 1), []);

  const setData = useCallback((updater: T | ((current: T | null) => T)) => {
    hasDataRef.current = true;
    setDataState((current) =>
      typeof updater === 'function' ? (updater as (c: T | null) => T)(current) : updater,
    );
  }, []);

  useEffect(() => {
    /* oxlint-disable react/set-state-in-effect -- fetch effect manages its loading state */
    if (!enabled) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    // Only show loading spinner before first data arrives; background polls/refetches stay seamless.
    if (!hasDataRef.current) setLoading(true);
    setError(null);
    /* oxlint-enable react/set-state-in-effect */

    loaderRef
      .current()
      .then((result) => {
        if (!cancelled) {
          hasDataRef.current = true;
          setDataState(result);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // deps are caller-supplied and drive refetches by design (pagination/filters).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- caller deps intentionally trigger refetch
  }, [nonce, enabled, ...deps]);

  return { data, loading, error, refetch, setData };
}