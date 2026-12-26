import { MapPin, Radio, Trophy } from 'lucide-react';
import type { NormalizedMatchDetail } from '../../types/cricket';
import { Badge } from '../ui/Badge';
import { FavoriteButton } from '../ui/FavoriteButton';
import { ShareMatchButton } from '../ui/ShareMatchButton';
import { TeamScorePanel } from './TeamScorePanel';

interface MatchHeaderProps {
  match: NormalizedMatchDetail;
}

/**
 * Broadcast Match Centre header displaying two balanced opposing team panels
 * with captain portraits, flags/logos, names, scores, wickets, overs, and run rates.
 */
export function MatchHeader({ match }: MatchHeaderProps) {
  const teamAInnings = match.innings.filter((i) => i.teamId === match.teamA.id);
  const teamBInnings = match.innings.filter((i) => i.teamId === match.teamB.id);
  const latestA = teamAInnings[teamAInnings.length - 1];
  const latestB = teamBInnings[teamBInnings.length - 1];

  return (
    <section className="stadium-glass-hero relative overflow-hidden rounded-3xl p-6 sm:p-7">
      <div className="pointer-events-none absolute -left-20 -top-20 h-60 w-60 rounded-full bg-emerald-400/12 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-20 -right-20 h-60 w-60 rounded-full bg-green-400/10 blur-3xl" />
      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-400 via-green-300 to-emerald-500" />

      {/* Meta badges */}
      <div className="relative flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={match.status === 'LIVE' ? 'green' : 'slate'}>
            {match.status === 'LIVE' && (
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-300 shadow-[0_0_8px_rgba(110,231,183,0.95)] motion-safe:animate-pulse" />
            )}
            {match.status}
          </Badge>
          {match.format && <Badge variant="green">{match.format}</Badge>}
          <Badge variant="slate">
            <Radio className="h-3 w-3 text-emerald-400" />
            Provider: {match.provider}
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-300">
          {match.tournament && (
            <span className="inline-flex items-center gap-1">
              <Trophy className="h-3.5 w-3.5 text-emerald-400" />
              {match.tournament}
            </span>
          )}
          {match.venue && (
            <span className="inline-flex items-center gap-1 text-slate-400">
              <MapPin className="h-3.5 w-3.5 text-slate-500" />
              {match.venue}
            </span>
          )}
          <FavoriteButton
            externalId={match.externalId}
            title={match.title}
            teamAName={match.teamA.name}
            teamBName={match.teamB.name}
            format={match.format}
            size="md"
            showLabel
          />
          <ShareMatchButton title={match.title} />
        </div>
      </div>

      {/* Balanced Two-Team Broadcast Scoreboard */}
      <div className="relative mt-6 grid gap-4 md:grid-cols-2">
        <TeamScorePanel team={match.teamA} innings={latestA} side="left" />
        <TeamScorePanel team={match.teamB} innings={latestB} side="right" />
      </div>

      {/* Status text */}
      {match.statusText && (
        <p className="relative mt-4 text-center text-sm font-bold text-emerald-300">
          {match.statusText}
        </p>
      )}
    </section>
  );
}
