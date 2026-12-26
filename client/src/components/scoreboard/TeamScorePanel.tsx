import type { NormalizedInningsScore, NormalizedTeam } from '../../types/cricket';
import { CaptainPortrait } from './CaptainPortrait';
import { TeamIdentity } from './TeamIdentity';

interface TeamScorePanelProps {
  team: NormalizedTeam;
  innings: NormalizedInningsScore | undefined;
  side: 'left' | 'right';
}

/**
 * Balanced broadcast-style opposing team panel with prominent captain portrait,
 * team identity, score, wickets, overs, and run rate.
 */
export function TeamScorePanel({ team, innings, side }: TeamScorePanelProps) {
  const isRight = side === 'right';

  return (
    <div
      className={`stadium-score-well flex items-center gap-4 rounded-2xl p-4 transition hover:border-emerald-400/35 ${
        isRight ? 'md:flex-row-reverse' : 'flex-row'
      }`}
    >
      <CaptainPortrait team={team} captain={team.captain} />

      <div
        className={`flex min-w-0 flex-1 flex-col gap-2 ${
          isRight ? 'md:items-end md:text-right' : 'items-start text-left'
        }`}
      >
        <TeamIdentity team={team} align={side} />

        <div className="font-mono tabular-nums">
          {innings ? (
            <div
              className={`flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 ${
                isRight ? 'md:justify-end' : 'justify-start'
              }`}
            >
              <span className="text-3xl font-black tracking-tight text-white sm:text-4xl">
                {innings.runs}/{innings.wickets}
              </span>
              <span className="text-xs font-semibold text-emerald-300">
                ({innings.overs} ov{innings.runRate ? ` · RR ${innings.runRate}` : ''})
              </span>
            </div>
          ) : (
            <p className="text-sm font-semibold text-slate-500">Yet to bat</p>
          )}
        </div>
      </div>
    </div>
  );
}
