import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../services/api";

export interface AsyncState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  errorStatus: number | null;
  elapsedMs: number | null;
  lastUpdated: string | null;
  refetch: () => void;
}

export function useAsyncData<T>(
  fetcher: (signal: AbortSignal) => Promise<{ data: T; elapsedMs: number }>,
  deps: readonly unknown[] = []
): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const refetch = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError(null);
    setErrorStatus(null);

    fetcherRef
      .current(controller.signal)
      .then((res) => {
        if (!active) return;
        setData(res.data);
        setElapsedMs(res.elapsedMs);
        setLastUpdated(new Date().toISOString());
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active || (err instanceof DOMException && err.name === "AbortError")) return;
        if (err instanceof ApiError) {
          setError(err.message);
          setErrorStatus(err.status);
        } else {
          setError("Unexpected error loading data.");
          setErrorStatus(null);
        }
        setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  return { data, loading, error, errorStatus, elapsedMs, lastUpdated, refetch };
}
