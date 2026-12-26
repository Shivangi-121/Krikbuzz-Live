import { BarChart3, Flame, Gauge, Target } from 'lucide-react';
import type { NormalizedMatchDetail, NormalizedScorecard } from '../../types/cricket';

interface MatchStatisticsPanelProps {
  match: NormalizedMatchDetail;
  scorecard: NormalizedScorecard | null;
  totalFours: number;
  totalSixes: number;
}

export function MatchStatisticsPanel({
  match,
  scorecard,
  totalFours,
  totalSixes,
}: MatchStatisticsPanelProps) {
  const totalBoundaries = totalFours + totalSixes;
  const foursPct = totalBoundaries > 0 ? Math.round((totalFours / totalBoundaries) * 100) : 0;
  const sixesPct = totalBoundaries > 0 ? 100 - foursPct : 0;

  const hasScorecardData = Boolean(scorecard && scorecard.innings.length > 0);

  return (
    <section aria-label="Match statistics" className="space-y-4">
      {/* Primary KPI Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="stadium-glass rounded-2xl p-5">
          <div className="flex items-center justify-between text-emerald-300">
            <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              Total Fours
            </span>
            <Flame className="h-4 w-4 text-emerald-400" />
          </div>
          <p className="mt-2 font-mono text-3xl font-black text-emerald-300 tabular-nums">
            {hasScorecardData ? totalFours : '—'}
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            {hasScorecardData ? `${totalFours * 4} runs via 4s` : 'Scorecard pending'}
          </p>
        </div>

        <div className="stadium-glass rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              Total Sixes
            </span>
            <BarChart3 className="h-4 w-4 text-amber-300" />
          </div>
          <p className="mt-2 font-mono text-3xl font-black text-amber-300 tabular-nums">
            {hasScorecardData ? totalSixes : '—'}
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            {hasScorecardData ? `${totalSixes * 6} runs via 6s` : 'Scorecard pending'}
          </p>
        </div>

        <div className="stadium-glass rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              Current Run Rate
            </span>
            <Gauge className="h-4 w-4 text-sky-300" />
          </div>
          <p className="mt-2 font-mono text-3xl font-black text-white tabular-nums">
            {match.runRate ?? '—'}
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            {match.runRate ? 'Runs per over' : 'Unavailable'}
          </p>
        </div>

        <div className="stadium-glass rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              Required Run Rate
            </span>
            <Target className="h-4 w-4 text-rose-300" />
          </div>
          <p className="mt-2 font-mono text-3xl font-black text-white tabular-nums">
            {match.requiredRunRate ?? '—'}
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            {match.requiredRunRate ? 'Needed to win' : 'Not applicable / unavailable'}
          </p>
        </div>
      </div>

      {/* Boundary Distribution Bar */}
      <div className="stadium-glass rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-white">Boundary Split (4s vs 6s)</h3>
          <span className="font-mono text-xs text-slate-400 tabular-nums">
            {totalBoundaries > 0 ? `${totalBoundaries} total boundaries` : 'No boundary data yet'}
          </span>
        </div>
        {totalBoundaries > 0 ? (
          <div className="mt-3 space-y-2">
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-900">
              <div
                className="bg-emerald-400 transition-all duration-300"
                style={{ width: `${foursPct}%` }}
                aria-label={`${totalFours} fours (${foursPct}%)`}
              />
              <div
                className="bg-amber-300 transition-all duration-300"
                style={{ width: `${sixesPct}%` }}
                aria-label={`${totalSixes} sixes (${sixesPct}%)`}
              />
            </div>
            <div className="flex items-center justify-between text-xs font-medium">
              <span className="text-emerald-300">
                Fours: {totalFours} ({foursPct}%)
              </span>
              <span className="text-amber-300">
                Sixes: {totalSixes} ({sixesPct}%)
              </span>
            </div>
          </div>
        ) : (
          <p className="mt-2 text-xs text-slate-400">
            Verified boundary breakdown will appear once provider scorecard data includes batting rows.
          </p>
        )}
      </div>

      {/* Innings Comparison */}
      {match.innings.length > 0 && (
        <div className="stadium-glass rounded-2xl p-5">
          <h3 className="text-sm font-bold text-white">Innings Comparison</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {match.innings.map((inn) => (
              <div
                key={`${inn.teamId}-${inn.inningsNumber}`}
                className="stadium-score-well flex items-center justify-between gap-3 rounded-xl px-4 py-3"
              >
                <div>
                  <p className="text-xs font-semibold text-slate-400">
                    Innings {inn.inningsNumber}
                  </p>
                  <p className="text-sm font-bold text-white">{inn.teamName}</p>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <p className="text-lg font-black text-emerald-300">
                    {inn.runs}/{inn.wickets}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    ({inn.overs} ov{inn.runRate ? ` · RR ${inn.runRate}` : ''})
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
