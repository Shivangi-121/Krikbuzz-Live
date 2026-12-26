import { useEffect, useRef, useState } from 'react';
import { fetchMatchBalls, fetchMatches } from '../services/matchService';
import type { BallEvent, MatchSummary } from '../types/match';

const POLL_INTERVAL_MS = 2000;
const MAX_RECENT_BALLS = 24;

export interface LiveMatchPollingState {
  matches: MatchSummary[];
  activeMatch: MatchSummary | null;
  balls: BallEvent[];
  lastSeq: number;
  loading: boolean;
  error: string | null;
  lastUpdatedAt: string | null;
}

/**
 * Temporarily polls GET /api/matches and GET /api/matches/:id/balls?since=<lastSeq>
 * every ~2 seconds. Will be replaced by WebSockets in Milestone 4.
 */
export function useLiveMatchPolling(targetMatchId = 'demo'): LiveMatchPollingState {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [balls, setBalls] = useState<BallEvent[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);

  const lastSeqRef = useRef<number>(0);

  useEffect(() => {
    let cancelled = false;
    let timerId: number | null = null;

    const poll = async (): Promise<void> => {
      try {
        const matchesData = await fetchMatches();
        if (cancelled) return;

        setMatches(matchesData.matches);

        const target =
          matchesData.matches.find((item) => item.id === targetMatchId) ??
          matchesData.matches[0] ??
          null;

        if (target) {
          const ballsData = await fetchMatchBalls(target.id, lastSeqRef.current, 100);
          if (cancelled) return;

          if (ballsData.balls.length > 0) {
            const newestSeq = ballsData.balls[ballsData.balls.length - 1].seq;
            lastSeqRef.current = Math.max(lastSeqRef.current, newestSeq);

            setBalls((prev) => {
              const seen = new Set(prev.map((b) => b.seq));
              const appended = ballsData.balls.filter((b) => !seen.has(b.seq));
              if (appended.length === 0) return prev;
              const combined = [...prev, ...appended];
              return combined.length > MAX_RECENT_BALLS
                ? combined.slice(combined.length - MAX_RECENT_BALLS)
                : combined;
            });
          }
        }

        setError(null);
        setLastUpdatedAt(new Date().toLocaleTimeString());
      } catch (err) {
        if (cancelled) return;
        const message =
          err instanceof Error ? err.message : 'Unable to fetch live match data from backend';
        setError(message);
      } finally {
        if (!cancelled) {
          setLoading(false);
          timerId = window.setTimeout(() => {
            void poll();
          }, POLL_INTERVAL_MS);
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
  }, [targetMatchId]);

  const activeMatch =
    matches.find((item) => item.id === targetMatchId) ?? matches[0] ?? null;

  return {
    matches,
    activeMatch,
    balls,
    lastSeq: lastSeqRef.current,
    loading,
    error,
    lastUpdatedAt,
  };
}
