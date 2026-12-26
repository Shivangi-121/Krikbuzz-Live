import { AlertCircle, ArrowLeft, MapPin, MessageSquareText, Radio, Trophy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Badge } from '../components/ui/Badge';
import {
  fetchCricketCommentary,
  fetchCricketMatchDetail,
  fetchCricketScorecard,
} from '../services/cricketDataService';
import type {
  NormalizedCommentary,
  NormalizedMatchDetail,
  NormalizedScorecard,
} from '../types/cricket';

export function MatchCentrePage() {
  const { id } = useParams<{ id: string }>();
  const [match, setMatch] = useState<NormalizedMatchDetail | null>(null);
  const [scorecard, setScorecard] = useState<NormalizedScorecard | null>(null);
  const [commentary, setCommentary] = useState<NormalizedCommentary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;

    const load = async () => {
      try {
        setLoading(true);
        const [detailRes, scorecardRes, commentaryRes] = await Promise.all([
          fetchCricketMatchDetail(id),
          fetchCricketScorecard(id),
          fetchCricketCommentary(id),
        ]);
        if (cancelled) return;
        setMatch(detailRes);
        setScorecard(scorecardRes);
        setCommentary(commentaryRes);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        setError(
          err instanceof Error ? err.message : 'Unable to load match details from provider.'
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-12 text-sm text-slate-400">
        Loading match centre...
      </div>
    );
  }

  if (error || !match) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12">
        <div className="rounded-2xl border border-rose-500/30 bg-[#140e19] p-6">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 text-rose-400" />
            <div className="space-y-2">
              <h1 className="text-base font-bold text-white">Match Centre Unavailable</h1>
              <p className="text-xs text-slate-300">
                {error ?? 'Match could not be found from the configured provider.'}
              </p>
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400 hover:text-emerald-300"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Live Matches
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <Link
        to="/"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 transition hover:text-emerald-300"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Live Matches
      </Link>

      {/* Match Header */}
      <section className="rounded-2xl border border-slate-800/90 bg-gradient-to-br from-[#0d182d] to-[#080e1a] p-6 shadow-xl">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={match.status === 'LIVE' ? 'yellow' : 'slate'}>{match.status}</Badge>
          {match.format && <Badge variant="slate">{match.format}</Badge>}
          <Badge variant="green">
            <Radio className="h-3 w-3" />
            Provider: {match.provider}
          </Badge>
        </div>

        <h1 className="mt-3 text-2xl font-black tracking-tight text-white sm:text-3xl">
          {match.title}
        </h1>

        <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-slate-400">
          {match.tournament && (
            <span className="inline-flex items-center gap-1">
              <Trophy className="h-3.5 w-3.5 text-emerald-400" />
              {match.tournament}
            </span>
          )}
          {match.venue && (
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5 text-slate-500" />
              {match.venue}
            </span>
          )}
        </div>

        {match.statusText && (
          <p className="mt-3 text-sm font-semibold text-yellow-300">{match.statusText}</p>
        )}

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {match.innings.map((inn) => (
            <div
              key={inn.inningsNumber}
              className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3"
            >
              <div>
                <p className="text-[11px] font-semibold text-slate-400 uppercase">
                  Innings {inn.inningsNumber}
                </p>
                <p className="text-sm font-bold text-white">{inn.teamName}</p>
              </div>
              <div className="text-right font-mono tabular-nums">
                <p className="text-xl font-extrabold text-white">
                  {inn.runs}/{inn.wickets}
                </p>
                <p className="text-[11px] text-slate-400">
                  ({inn.overs} ov{inn.runRate ? ` · RR ${inn.runRate}` : ''})
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Scorecards */}
      {scorecard && scorecard.innings.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-lg font-extrabold tracking-wide text-white uppercase">Scorecard</h2>
          {scorecard.innings.map((inn) => (
            <div
              key={inn.inningsNumber}
              className="rounded-2xl border border-slate-800/90 bg-[#0b1324]/95 p-5"
            >
              <div className="flex flex-wrap items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-base font-bold text-white">
                  {inn.battingTeam} — Innings {inn.inningsNumber}
                </h3>
                <span className="font-mono text-sm font-bold text-emerald-300 tabular-nums">
                  {inn.runs}/{inn.wickets} ({inn.overs} ov)
                </span>
              </div>

              {inn.batting.length > 0 && (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-[11px] text-slate-400 uppercase">
                        <th className="pb-2 pr-3">Batter</th>
                        <th className="px-2 pb-2 text-right">R</th>
                        <th className="px-2 pb-2 text-right">B</th>
                        <th className="px-2 pb-2 text-right">4s</th>
                        <th className="px-2 pb-2 text-right">6s</th>
                        <th className="pl-2 pb-2 text-right">SR</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                      {inn.batting.map((b) => (
                        <tr key={b.playerId}>
                          <td className="py-2 pr-3 font-sans">
                            <span className="font-semibold text-white">
                              {b.playerName}
                              {b.isActive ? '*' : ''}
                            </span>
                            {b.dismissal && (
                              <span className="block text-[11px] text-slate-500">
                                {b.dismissal}
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2 text-right font-bold text-white">{b.runs}</td>
                          <td className="px-2 py-2 text-right text-slate-400">{b.balls}</td>
                          <td className="px-2 py-2 text-right text-slate-300">{b.fours}</td>
                          <td className="px-2 py-2 text-right text-slate-300">{b.sixes}</td>
                          <td className="pl-2 py-2 text-right text-emerald-300">
                            {b.strikeRate ?? '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {inn.bowling.length > 0 && (
                <div className="mt-5 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-[11px] text-slate-400 uppercase">
                        <th className="pb-2 pr-3">Bowler</th>
                        <th className="px-2 pb-2 text-right">O</th>
                        <th className="px-2 pb-2 text-right">M</th>
                        <th className="px-2 pb-2 text-right">R</th>
                        <th className="px-2 pb-2 text-right">W</th>
                        <th className="pl-2 pb-2 text-right">ECON</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                      {inn.bowling.map((bw) => (
                        <tr key={bw.playerId}>
                          <td className="py-2 pr-3 font-sans font-semibold text-white">
                            {bw.playerName}
                          </td>
                          <td className="px-2 py-2 text-right text-slate-300">{bw.overs}</td>
                          <td className="px-2 py-2 text-right text-slate-400">{bw.maidens}</td>
                          <td className="px-2 py-2 text-right text-slate-300">{bw.runs}</td>
                          <td className="px-2 py-2 text-right font-bold text-yellow-300">
                            {bw.wickets}
                          </td>
                          <td className="pl-2 py-2 text-right text-emerald-300">
                            {bw.economy ?? '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </section>
      )}

      {/* Official Provider Ball-by-Ball Commentary */}
      <section className="rounded-2xl border border-slate-800/90 bg-[#0b1324]/95 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <MessageSquareText className="h-4 w-4 text-emerald-400" />
            <h2 className="text-base font-bold text-white">Ball-by-Ball Commentary</h2>
          </div>
          <Badge variant="slate">Provider-Sourced (Official)</Badge>
        </div>

        {!commentary || !commentary.available ? (
          <p className="py-6 text-center text-sm text-slate-400">
            Ball-by-ball commentary is currently unavailable.
          </p>
        ) : (
          <ul className="divide-y divide-slate-800/60">
            {commentary.events.map((ev) => (
              <li key={ev.externalEventId} className="flex items-start gap-3 py-3 text-xs">
                <span className="mt-0.5 w-11 shrink-0 font-mono font-bold text-slate-400 tabular-nums">
                  {ev.overNumber}.{ev.ballInOver}
                </span>
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded border font-mono text-[11px] font-bold ${
                    ev.isWicket
                      ? 'border-rose-500/40 bg-rose-500/20 text-rose-300'
                      : ev.isSix
                      ? 'border-yellow-400/50 bg-yellow-400/20 text-yellow-300'
                      : ev.isFour
                      ? 'border-emerald-500/40 bg-emerald-500/20 text-emerald-300'
                      : 'border-slate-700 bg-slate-800/80 text-slate-300'
                  }`}
                >
                  {ev.isWicket ? 'W' : ev.runs + ev.extraRuns}
                </span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-slate-200">
                    {ev.commentary ?? 'No commentary text provided for this delivery.'}
                  </p>
                  {ev.timestamp && (
                    <p className="font-mono text-[10px] text-slate-500">
                      {new Date(ev.timestamp).toLocaleTimeString()}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
