import { ArrowRight, Clock, MapPin, Trophy } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { NormalizedLiveMatch } from '../../types/cricket';
import { TeamLogo } from '../players/TeamLogo';
import { Badge } from '../ui/Badge';

interface HeroLiveMatchProps {
  match: NormalizedLiveMatch;
  isStale?: boolean;
}

export function HeroLiveMatch({ match, isStale = false }: HeroLiveMatchProps) {
  const teamAInnings = match.innings.find((i) => i.teamId === match.teamA.id);
  const teamBInnings = match.innings.find((i) => i.teamId === match.teamB.id);

  return (
    <div className="relative overflow-hidden rounded-3xl border border-emerald-500/30 bg-gradient-to-br from-[#0e1c36] via-[#0a1324] to-[#060b16] p-6 shadow-2xl sm:p-8">
      <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-emerald-500/10 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -left-24 h-72 w-72 rounded-full bg-yellow-400/10 blur-3xl" />
      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-400 via-lime-300 to-yellow-400" />

      {/* Top Meta Row */}
      <div className="relative flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="yellow">
            <span className="h-2 w-2 rounded-full bg-lime-300 motion-safe:animate-pulse" />
            LIVE NOW
          </Badge>
          {isStale && <Badge variant="red">STALE DATA</Badge>}
          {match.format && <Badge variant="green">{match.format}</Badge>}
          {match.tournament && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
              <Trophy className="h-3.5 w-3.5 text-emerald-400" />
              {match.tournament}
            </span>
          )}
        </div>
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-400">
          <Clock className="h-3.5 w-3.5 text-slate-500" />
          Updated {new Date(match.lastSyncedAt).toLocaleTimeString()}
        </span>
      </div>

      {/* Broadcast Scoreboard */}
      <div className="relative mt-6 grid gap-4 md:grid-cols-2">
        {[
          { team: match.teamA, innings: teamAInnings },
          { team: match.teamB, innings: teamBInnings },
        ].map(({ team, innings }) => (
          <div
            key={team.id}
            className="flex items-center justify-between gap-4 rounded-2xl border border-slate-700/60 bg-slate-900/60 p-4 backdrop-blur-sm"
          >
            <div className="flex min-w-0 items-center gap-3.5">
              <TeamLogo name={team.name} code={team.code} logoUrl={team.logoUrl} size="lg" />
              <div className="min-w-0">
                <p className="truncate text-lg font-extrabold text-white sm:text-xl">
                  {team.name}
                </p>
                <p className="text-xs font-medium text-slate-400">
                  {innings ? `Innings ${innings.inningsNumber}` : 'Yet to bat'}
                </p>
              </div>
            </div>

            <div className="shrink-0 text-right font-mono tabular-nums">
              {innings ? (
                <>
                  <p className="text-3xl font-black tracking-tight text-white sm:text-4xl">
                    {innings.runs}/{innings.wickets}
                  </p>
                  <p className="text-xs text-emerald-300">
                    ({innings.overs} ov{innings.runRate ? ` · RR ${innings.runRate}` : ''})
                  </p>
                </>
              ) : (
                <p className="text-sm font-semibold text-slate-500">—</p>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Bottom Status + Action */}
      <div className="relative mt-6 flex flex-col justify-between gap-4 border-t border-slate-800/80 pt-4 sm:flex-row sm:items-center">
        <div className="space-y-1">
          {match.statusText && (
            <p className="text-sm font-bold text-yellow-300">{match.statusText}</p>
          )}
          {match.venue && (
            <p className="flex items-center gap-1.5 text-xs text-slate-400">
              <MapPin className="h-3.5 w-3.5 text-slate-500" />
              {match.venue}
            </p>
          )}
        </div>

        <Link
          to={`/matches/${encodeURIComponent(match.externalId)}`}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400"
        >
          Open Match Centre
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}
