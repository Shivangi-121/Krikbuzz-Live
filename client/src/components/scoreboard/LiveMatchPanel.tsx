import { AlertCircle, MapPin, Radio, RefreshCw } from 'lucide-react';
import type { BallEvent, MatchSummary } from '../../types/match';
import { Badge } from '../ui/Badge';

interface LiveMatchPanelProps {
  match: MatchSummary | null;
  balls: BallEvent[];
  loading: boolean;
  error: string | null;
  lastUpdatedAt: string | null;
}

function formatBallLabel(ball: BallEvent): string {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'WIDE') {
    return ball.extraRuns > 1 ? `${ball.extraRuns}Wd` : 'Wd';
  }
  if (ball.extraType === 'NO_BALL') {
    return ball.batsmanRuns > 0 ? `${ball.totalRuns}Nb` : 'Nb';
  }
  if (ball.extraType === 'BYE') {
    return `${ball.extraRuns}B`;
  }
  if (ball.extraType === 'LEG_BYE') {
    return `${ball.extraRuns}Lb`;
  }
  return String(ball.batsmanRuns);
}

function getBallChipStyle(ball: BallEvent): string {
  if (ball.isWicket) {
    return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
  }
  if (ball.extraType === 'WIDE' || ball.extraType === 'NO_BALL') {
    return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  }
  if (ball.batsmanRuns === 6) {
    return 'bg-yellow-400/20 text-yellow-300 border-yellow-400/50';
  }
  if (ball.batsmanRuns === 4) {
    return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
  }
  return 'bg-slate-800/80 text-slate-300 border-slate-700';
}

function getStatusBadge(status: MatchSummary['status']) {
  if (status === 'LIVE') {
    return (
      <Badge variant="green">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
        LIVE
      </Badge>
    );
  }
  if (status === 'COMPLETED') {
    return <Badge variant="slate">COMPLETED</Badge>;
  }
  return <Badge variant="yellow">UPCOMING</Badge>;
}

export function LiveMatchPanel({
  match,
  balls,
  loading,
  error,
  lastUpdatedAt,
}: LiveMatchPanelProps) {
  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-800/90 bg-[#0b1324]/95 p-6 text-sm text-slate-400">
        <div className="flex items-center gap-2.5">
          <RefreshCw className="h-4 w-4 animate-spin text-emerald-400" />
          <span>Fetching persisted match state from backend API...</span>
        </div>
      </div>
    );
  }

  if (error || !match) {
    return (
      <div className="rounded-2xl border border-rose-500/30 bg-[#140e19] p-6">
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
          <div className="space-y-1">
            <p className="text-sm font-bold text-rose-200">
              {error ? 'Live Match Feed Unavailable' : 'No Matches Found in Database'}
            </p>
            <p className="text-xs leading-relaxed text-slate-400">
              {error
                ? 'Could not load persisted match data from GET /api/matches. Make sure PostgreSQL is running, migrations are applied, and the demo match is seeded.'
                : 'Start PostgreSQL and run `npm run db:seed` inside server/ to create the demo match.'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  const recentDeliveries = balls.slice(-12);
  const runRate =
    match.legalBalls > 0 ? ((match.score / match.legalBalls) * 6).toFixed(2) : '0.00';

  return (
    <article className="relative overflow-hidden rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-[#0d182d] via-[#0a1324] to-[#080e1a] p-6 shadow-2xl">
      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-400 via-yellow-400 to-emerald-500" />

      {/* Top metadata row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {getStatusBadge(match.status)}
          <Badge variant="slate">
            <Radio className="h-3 w-3 text-emerald-400" />
            Persisted Backend Data
          </Badge>
          <span className="text-xs font-medium text-slate-400">{match.title}</span>
        </div>
        <span className="font-mono text-[11px] text-slate-400">
          {lastUpdatedAt ? `Polled ${lastUpdatedAt}` : 'Polling every 2s'}
        </span>
      </div>

      {/* Matchup & Score */}
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-emerald-500/30 bg-slate-900/75 p-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-[11px] font-semibold tracking-wider text-emerald-400 uppercase">
                Innings {match.currentInnings} · Batting
              </p>
              <p className="mt-1 text-lg font-extrabold text-white">{match.battingTeam}</p>
            </div>
            <div className="text-right">
              <p className="font-mono text-3xl font-black tracking-tight text-white tabular-nums">
                {match.score}/{match.wickets}
              </p>
              <p className="font-mono text-xs text-slate-300 tabular-nums">
                ({match.overs} ov · CRR {runRate})
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4">
          <div className="flex h-full items-center justify-between gap-4">
            <div>
              <p className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                Bowling
              </p>
              <p className="mt-1 text-lg font-bold text-slate-200">{match.bowlingTeam}</p>
            </div>
            <div className="text-right">
              <p className="font-mono text-xs text-slate-400">Match ID</p>
              <p className="font-mono text-sm font-semibold text-yellow-300">{match.id}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Venue & Recent Balls */}
      <div className="mt-5 flex flex-col justify-between gap-4 border-t border-slate-800/80 pt-4 sm:flex-row sm:items-center">
        <p className="flex items-center gap-1.5 text-xs text-slate-400">
          <MapPin className="h-3.5 w-3.5 text-slate-500" />
          {match.venue}
        </p>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            Recent:
          </span>
          {recentDeliveries.length === 0 ? (
            <span className="text-xs text-slate-500">Waiting for first delivery...</span>
          ) : (
            recentDeliveries.map((ball) => (
              <span
                key={ball.seq}
                title={`Seq #${ball.seq} · Over ${ball.overNumber}.${ball.ballInOver}${
                  ball.wicketType ? ` · ${ball.wicketType}` : ''
                }${ball.extraType ? ` · ${ball.extraType}` : ''}`}
                className={`flex h-7 min-w-7 items-center justify-center rounded-md border px-1.5 font-mono text-xs font-bold ${getBallChipStyle(
                  ball
                )}`}
              >
                {formatBallLabel(ball)}
              </span>
            ))
          )}
        </div>
      </div>
    </article>
  );
}
