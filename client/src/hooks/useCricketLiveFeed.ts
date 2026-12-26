import { useEffect, useState } from 'react';
import {
  fetchCricketLiveMatches,
  fetchCricketStatus,
} from '../services/cricketDataService';
import type {
  CricketDataStatusDTO,
  LiveMatchesApiResponse,
} from '../types/cricket';

const FEED_POLL_INTERVAL_MS = 5000;

export interface CricketLiveFeedState {
  status: CricketDataStatusDTO | null;
  liveFeed: LiveMatchesApiResponse | null;
  loading: boolean;
  error: string | null;
}

/**
 * Polls the centralized backend endpoints (/api/cricket/status and /api/cricket/live-matches).
 * Never calls any external cricket provider directly from the browser.
 */
export function useCricketLiveFeed(): CricketLiveFeedState {
  const [status, setStatus] = useState<CricketDataStatusDTO | null>(null);
  const [liveFeed, setLiveFeed] = useState<LiveMatchesApiResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timerId: number | null = null;

    const poll = async (): Promise<void> => {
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
            void poll();
          }, FEED_POLL_INTERVAL_MS);
        }
      }
    };

    void poll();

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, []);

  return { status, liveFeed, loading, error };
}
