import { ArrowRight, Clock, MapPin, Trophy } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { NormalizedLiveMatch } from '../../types/cricket';
import { TeamLogo } from '../players/TeamLogo';
import { Badge } from '../ui/Badge';
import { FavoriteButton } from '../ui/FavoriteButton';
import { ShareMatchButton } from '../ui/ShareMatchButton';

interface HeroLiveMatchProps {
  match: NormalizedLiveMatch;
  isStale?: boolean;
}

export function HeroLiveMatch({ match, isStale = false }: HeroLiveMatchProps) {
  const teamAInnings = match.innings.find((i) => i.teamId === match.teamA.id);
  const teamBInnings = match.innings.find((i) => i.teamId === match.teamB.id);

  return (
    <div className="stadium-glass-hero relative overflow-hidden rounded-3xl p-6 sm:p-8">
      <div className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-emerald-400/15 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -left-20 h-64 w-64 rounded-full bg-green-500/12 blur-3xl" />
      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-400 via-green-300 to-emerald-500" />

      {/* Top Meta Row */}
      <div className="relative flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="green">
            <span className="h-2 w-2 rounded-full bg-emerald-300 shadow-[0_0_8px_rgba(110,231,183,0.95)] motion-safe:animate-pulse" />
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
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-400">
            <Clock className="h-3.5 w-3.5 text-slate-500" />
            Updated {new Date(match.lastSyncedAt).toLocaleTimeString()}
          </span>
          <FavoriteButton
            externalId={match.externalId}
            title={match.title}
            teamAName={match.teamA.name}
            teamBName={match.teamB.name}
            format={match.format}
            size="md"
            showLabel
          />
          <ShareMatchButton
            title={match.title}
            url={
              typeof window !== 'undefined'
                ? `${window.location.origin}/matches/${encodeURIComponent(match.externalId)}`
                : undefined
            }
          />
        </div>
      </div>

      {/* Broadcast Scoreboard */}
      <div className="relative mt-6 grid gap-4 md:grid-cols-2">
        {[
          { team: match.teamA, innings: teamAInnings },
          { team: match.teamB, innings: teamBInnings },
        ].map(({ team, innings }) => (
          <div
            key={team.id}
            className="stadium-score-well flex items-center justify-between gap-4 rounded-2xl p-4"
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
