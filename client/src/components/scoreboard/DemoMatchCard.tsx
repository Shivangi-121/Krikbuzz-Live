import { MapPin, Sparkles, TrendingUp } from 'lucide-react';
import type { DemoMatch } from '../../types/match';
import { Badge } from '../ui/Badge';

interface DemoMatchCardProps {
  match: DemoMatch;
}

function getBallChipStyle(ball: string): string {
  if (ball === 'W') {
    return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
  }
  if (ball === '6') {
    return 'bg-yellow-400/20 text-yellow-300 border-yellow-400/50';
  }
  if (ball === '4') {
    return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
  }
  return 'bg-slate-800/80 text-slate-300 border-slate-700';
}

export function DemoMatchCard({ match }: DemoMatchCardProps) {
  return (
    <article className="group relative overflow-hidden rounded-2xl border border-slate-800/90 bg-gradient-to-br from-[#0d162a] via-[#0a1222] to-[#080e1a] p-6 shadow-2xl transition-all duration-300 hover:border-emerald-500/40 hover:shadow-emerald-950/30">
      {/* Subtle top broadcast accent bar */}
      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-400 via-yellow-400 to-emerald-500 opacity-85" />

      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="green">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
            Featured Preview
          </Badge>
          <Badge variant="yellow">DEMO DATA</Badge>
          <span className="text-xs font-medium text-slate-400">{match.series}</span>
        </div>
        <span className="rounded-md border border-slate-700/80 bg-slate-900/80 px-2.5 py-1 font-mono text-xs font-semibold text-slate-300">
          {match.format}
        </span>
      </div>

      {/* Teams & Scores */}
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {/* Batting Team */}
        <div className="rounded-xl border border-emerald-500/25 bg-slate-900/70 p-4 transition group-hover:border-emerald-500/40">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 font-mono text-xs font-bold text-emerald-300 ring-1 ring-emerald-500/30">
                {match.battingTeam.code}
              </div>
              <div>
                <p className="text-sm font-bold text-white">{match.battingTeam.name}</p>
                <p className="text-[11px] font-medium text-emerald-400">Batting</p>
              </div>
            </div>
            <div className="text-right">
              <p className="font-mono text-2xl font-bold tracking-tight text-white tabular-nums">
                {match.battingTeam.score}
              </p>
              <p className="font-mono text-xs text-slate-400 tabular-nums">
                ({match.battingTeam.overs} ov · CRR {match.battingTeam.runRate})
              </p>
            </div>
          </div>
        </div>

        {/* Bowling Team */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-800 font-mono text-xs font-bold text-slate-300 ring-1 ring-slate-700">
                {match.bowlingTeam.code}
              </div>
              <div>
                <p className="text-sm font-bold text-slate-200">{match.bowlingTeam.name}</p>
                <p className="text-[11px] font-medium text-slate-400">1st Innings</p>
              </div>
            </div>
            <div className="text-right">
              <p className="font-mono text-2xl font-bold tracking-tight text-slate-200 tabular-nums">
                {match.bowlingTeam.score}
              </p>
              <p className="font-mono text-xs text-slate-400 tabular-nums">
                ({match.bowlingTeam.overs} ov · RR {match.bowlingTeam.runRate})
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Status + Recent Over Strip */}
      <div className="mt-5 flex flex-col justify-between gap-4 border-t border-slate-800/80 pt-4 sm:flex-row sm:items-center">
        <div className="space-y-1">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-yellow-300">
            <Sparkles className="h-4 w-4 shrink-0" />
            {match.statusText}
          </p>
          <p className="flex items-center gap-1.5 text-xs text-slate-400">
            <MapPin className="h-3.5 w-3.5 text-slate-500" />
            {match.venue}
            {match.requiredRate && (
              <span className="ml-2 inline-flex items-center gap-1 font-mono text-slate-300">
                <TrendingUp className="h-3 w-3 text-emerald-400" />
                RRR {match.requiredRate}
              </span>
            )}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="mr-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            Last 6:
          </span>
          {match.recentBalls.map((ball, index) => (
            <span
              key={`${ball}-${index}`}
              className={`flex h-7 w-7 items-center justify-center rounded-md border font-mono text-xs font-bold ${getBallChipStyle(
                ball
              )}`}
            >
              {ball}
            </span>
          ))}
        </div>
      </div>
    </article>
  );
}
