import { ArrowRight, MapPin, Trophy } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { NormalizedLiveMatch } from '../../types/cricket';
import { Badge } from '../ui/Badge';

interface LiveMatchCardProps {
  match: NormalizedLiveMatch;
  isStale?: boolean;
}

export function LiveMatchCard({ match, isStale = false }: LiveMatchCardProps) {
  const teamAInnings = match.innings.find((i) => i.teamId === match.teamA.id);
  const teamBInnings = match.innings.find((i) => i.teamId === match.teamB.id);

  return (
    <Link
      to={`/matches/${encodeURIComponent(match.externalId)}`}
      className="group relative flex flex-col overflow-hidden rounded-2xl border border-slate-800/90 bg-gradient-to-br from-[#0d182d] via-[#0a1324] to-[#080e1a] p-5 shadow-xl transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-500/50 hover:shadow-emerald-950/30"
    >
      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-400 via-yellow-400 to-emerald-500" />

      {/* Top row: status + format + tournament */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge variant="yellow">
            <span className="h-1.5 w-1.5 rounded-full bg-yellow-300 animate-pulse" />
            LIVE
          </Badge>
          {isStale && <Badge variant="red">STALE</Badge>}
          {match.format && (
            <span className="rounded-md border border-slate-700/80 bg-slate-900/80 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-300">
              {match.format}
            </span>
          )}
        </div>
        {match.tournament && (
          <span className="inline-flex items-center gap-1 truncate text-[11px] font-medium text-slate-400">
            <Trophy className="h-3 w-3 shrink-0 text-emerald-400" />
            {match.tournament}
          </span>
        )}
      </div>

      {/* Teams & Scores */}
      <div className="mt-4 space-y-2.5">
        {[
          { team: match.teamA, innings: teamAInnings },
          { team: match.teamB, innings: teamBInnings },
        ].map(({ team, innings }) => (
          <div
            key={team.id}
            className="flex items-center justify-between gap-3 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3.5 py-2.5"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              {team.logoUrl ? (
                <img
                  src={team.logoUrl}
                  alt={team.name}
                  className="h-7 w-7 rounded-full object-cover ring-1 ring-slate-700"
                />
              ) : (
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 font-mono text-[10px] font-bold text-emerald-300 ring-1 ring-emerald-500/30">
                  {team.code}
                </div>
              )}
              <span className="truncate text-sm font-bold text-white">{team.name}</span>
            </div>

            <div className="shrink-0 text-right font-mono tabular-nums">
              {innings ? (
                <>
                  <span className="text-base font-extrabold text-white">
                    {innings.runs}/{innings.wickets}
                  </span>
                  <span className="ml-1.5 text-[11px] text-slate-400">({innings.overs})</span>
                </>
              ) : (
                <span className="text-xs text-slate-500">Yet to bat</span>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Situation + Venue */}
      <div className="mt-4 flex items-end justify-between gap-3 border-t border-slate-800/80 pt-3">
        <div className="min-w-0 space-y-1">
          {match.statusText && (
            <p className="truncate text-xs font-semibold text-yellow-300">{match.statusText}</p>
          )}
          {match.venue && (
            <p className="flex items-center gap-1 truncate text-[11px] text-slate-400">
              <MapPin className="h-3 w-3 shrink-0 text-slate-500" />
              {match.venue}
            </p>
          )}
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-emerald-400 transition group-hover:translate-x-0.5">
          Match Centre
          <ArrowRight className="h-3.5 w-3.5" />
        </span>
      </div>
    </Link>
  );
}
