import { useCallback, useEffect, useState } from 'react';
import {
  fetchCricketLiveMatches,
  fetchCricketStatus,
} from '../services/cricketDataService';
import type {
  CricketDataStatusDTO,
  LiveMatchesApiResponse,
} from '../types/cricket';
import { useLiveSocket, type SocketConnectionState } from './useLiveSocket';

const FALLBACK_POLL_INTERVAL_MS = 15000;

export interface CricketLiveFeedState {
  status: CricketDataStatusDTO | null;
  liveFeed: LiveMatchesApiResponse | null;
  loading: boolean;
  error: string | null;
  socketState: SocketConnectionState;
  lastSeq: number;
}

/**
 * Fetches initial state via REST and receives real-time updates over Socket.IO.
 * Keeps a light fallback REST status refresh so data freshness stays accurate even on proxy issues.
 */
export function useCricketLiveFeed(): CricketLiveFeedState {
  const [status, setStatus] = useState<CricketDataStatusDTO | null>(null);
  const [liveFeed, setLiveFeed] = useState<LiveMatchesApiResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const handleSocketLiveMatches = useCallback((payload: LiveMatchesApiResponse) => {
    setLiveFeed(payload);
    setError(null);
    setLoading(false);
    setStatus((prev) =>
      prev
        ? {
            ...prev,
            providerStatus: payload.providerStatus,
            liveMatchCount: payload.matches.length,
            demoFallbackActive: payload.demoFallbackActive,
            isStale: payload.isStale,
            lastSuccessfulSyncAt: payload.lastSuccessfulSyncAt,
            errorMessage: payload.errorMessage,
          }
        : prev
    );
  }, []);

  const { socketState, lastSeq } = useLiveSocket({
    onLiveMatches: handleSocketLiveMatches,
  });

  useEffect(() => {
    let cancelled = false;
    let timerId: number | null = null;

    const refresh = async (): Promise<void> => {
      try {
        const [statusRes, liveRes] = await Promise.all([
          fetchCricketStatus(),
          fetchCricketLiveMatches(),
        ]);
        if (cancelled) return;
        setStatus(statusRes);
        setLiveFeed(liveRes);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        const message =
          err instanceof Error ? err.message : 'Unable to reach cricket data service';
        setError(message);
      } finally {
        if (!cancelled) {
          setLoading(false);
          timerId = window.setTimeout(() => {
            void refresh();
          }, FALLBACK_POLL_INTERVAL_MS);
        }
      }
    };

    void refresh();

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, []);

  return { status, liveFeed, loading, error, socketState, lastSeq };
}
