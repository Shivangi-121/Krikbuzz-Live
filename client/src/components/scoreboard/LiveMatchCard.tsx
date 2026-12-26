import { ArrowRight, MapPin, Trophy } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { NormalizedLiveMatch } from '../../types/cricket';
import { TeamLogo } from '../players/TeamLogo';
import { Badge } from '../ui/Badge';
import { FavoriteButton } from '../ui/FavoriteButton';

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
      className="stadium-glass group relative flex flex-col overflow-hidden rounded-2xl p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-400/50 hover:shadow-[0_16px_42px_rgba(0,0,0,0.48),0_0_24px_rgba(16,185,129,0.14)]"
    >
      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-400 via-green-300 to-emerald-500 opacity-90" />

      {/* Top row: status + format + tournament */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge variant="green">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-300 shadow-[0_0_6px_rgba(110,231,183,0.9)] motion-safe:animate-pulse" />
            LIVE
          </Badge>
          {isStale && <Badge variant="red">STALE</Badge>}
          {match.format && (
            <span className="rounded-md border border-slate-700/80 bg-slate-900/80 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-300">
              {match.format}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {match.tournament && (
            <span className="inline-flex items-center gap-1 truncate text-[11px] font-medium text-slate-400">
              <Trophy className="h-3 w-3 shrink-0 text-emerald-400" />
              {match.tournament}
            </span>
          )}
          <FavoriteButton
            externalId={match.externalId}
            title={match.title}
            teamAName={match.teamA.name}
            teamBName={match.teamB.name}
            format={match.format}
          />
        </div>
      </div>

      {/* Teams & Scores */}
      <div className="mt-4 space-y-2.5">
        {[
          { team: match.teamA, innings: teamAInnings },
          { team: match.teamB, innings: teamBInnings },
        ].map(({ team, innings }) => (
          <div
            key={team.id}
            className="stadium-score-well flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <TeamLogo name={team.name} code={team.code} logoUrl={team.logoUrl} size="sm" />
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
