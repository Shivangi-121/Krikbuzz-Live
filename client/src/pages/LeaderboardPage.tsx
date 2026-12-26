import { RefreshCw, Trophy } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { PredictionCard } from '../components/predictions/PredictionCard';
import { Badge } from '../components/ui/Badge';
import { MatchSelector } from '../components/ui/MatchSelector';
import { extractApiError } from '../services/api';
import { fetchLeaderboard, type LeaderboardEntry } from '../services/communityService';
import { fetchMatches } from '../services/matchService';
import { useAuthStore } from '../store/useAuthStore';
import type { MatchSummary } from '../types/match';

export function LeaderboardPage() {
  const { user } = useAuthStore();
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState('');
  const [matchesLoading, setMatchesLoading] = useState(true);
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMatches = useCallback(async () => {
    setMatchesLoading(true);
    try {
      const data = await fetchMatches();
      setMatches(data.matches);
      setSelectedMatchId((prev) => {
        if (prev && data.matches.some((m) => m.id === prev)) return prev;
        const preferred = data.matches.find((m) => m.status === 'LIVE') ?? data.matches[0];
        return preferred?.id ?? '';
      });
    } catch (err) {
      const { message } = extractApiError(err, 'Unable to load matches.');
      setError(message);
    } finally {
      setMatchesLoading(false);
    }
  }, []);

  const loadLeaderboard = useCallback(async (matchId: string) => {
    if (!matchId) {
      setEntries([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await fetchLeaderboard(matchId);
      setEntries(data.leaderboard);
    } catch (err) {
      const { message } = extractApiError(err, 'Unable to load leaderboard.');
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  useEffect(() => {
    void loadLeaderboard(selectedMatchId);
  }, [selectedMatchId, loadLeaderboard]);

  const selectedMatch = matches.find((m) => m.id === selectedMatchId) ?? null;

  return (
    <section className="mx-auto max-w-7xl overflow-x-hidden px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2">
            <Badge variant="green">
              <Trophy className="h-3 w-3" />
              Live Standings
            </Badge>
          </div>
          <h1 className="text-3xl font-black tracking-tight text-white sm:text-4xl">
            Prediction Leaderboard
          </h1>
          <p className="mt-1 text-sm text-slate-300">
            Persisted rankings powered by PostgreSQL exact-once over settlement.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <MatchSelector
            matches={matches}
            selectedId={selectedMatchId}
            onChange={setSelectedMatchId}
            loading={matchesLoading}
          />
          <button
            type="button"
            disabled={loading || !selectedMatchId}
            onClick={() => void loadLeaderboard(selectedMatchId)}
            className="inline-flex h-[42px] items-center gap-1.5 rounded-xl border border-emerald-400/25 bg-slate-950/80 px-3.5 text-xs font-semibold text-emerald-200 transition hover:border-emerald-400/50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <div className="stadium-glass overflow-hidden rounded-2xl border border-emerald-400/20">
            <div className="flex items-center justify-between border-b border-slate-800/80 px-5 py-4">
              <h2 className="text-base font-bold text-white">
                {selectedMatch ? selectedMatch.title : 'Match Standings'}
              </h2>
              <span className="text-xs text-slate-400">{entries.length} fans ranked</span>
            </div>

            {error && (
              <div
                role="alert"
                className="m-4 rounded-xl border border-rose-500/35 bg-rose-500/15 p-3.5 text-sm text-rose-200"
              >
                {error}
              </div>
            )}

            {loading ? (
              <div className="p-8 text-center text-sm text-slate-400">Loading leaderboard...</div>
            ) : entries.length === 0 ? (
              <div className="p-8 text-center">
                <Trophy className="mx-auto mb-2 h-8 w-8 text-slate-600" />
                <p className="text-sm font-medium text-slate-300">No predictions recorded yet</p>
                <p className="mt-1 text-xs text-slate-400">
                  Be the first to predict an over for this match.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-800/80 bg-black/30 text-[11px] uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-5 py-3">Rank</th>
                      <th className="px-5 py-3">Fan</th>
                      <th className="px-5 py-3 text-right">Predictions</th>
                      <th className="px-5 py-3 text-right">Points</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {entries.map((entry) => {
                      const isSelf = user?.id === entry.userId;
                      const rankTone =
                        entry.rank === 1
                          ? 'text-amber-300'
                          : entry.rank === 2
                            ? 'text-slate-200'
                            : entry.rank === 3
                              ? 'text-orange-300'
                              : 'text-emerald-300';
                      return (
                        <tr
                          key={entry.userId}
                          className={
                            isSelf
                              ? 'bg-emerald-500/15 text-white'
                              : 'text-slate-200 transition hover:bg-white/5'
                          }
                        >
                          <td className={`px-5 py-3.5 font-mono font-black tabular-nums ${rankTone}`}>
                            #{entry.rank}
                          </td>
                          <td className="px-5 py-3.5 font-semibold">
                            {entry.name}
                            {isSelf && (
                              <span className="ml-2 rounded-full bg-emerald-500/30 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-200">
                                You
                              </span>
                            )}
                          </td>
                          <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-300">
                            {entry.predictionsCount}
                          </td>
                          <td className="px-5 py-3.5 text-right font-mono font-black tabular-nums text-amber-300">
                            {entry.totalPoints}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5">
          <PredictionCard
            match={selectedMatch}
            onPredicted={() => void loadLeaderboard(selectedMatchId)}
          />
        </div>
      </div>
    </section>
  );
}
