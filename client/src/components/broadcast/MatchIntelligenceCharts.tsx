import { BarChart3, TrendingUp, Users } from 'lucide-react';
import type { DemoBroadcastSnapshot } from '../../data/demoBroadcastMatch';
import { Badge } from '../ui/Badge';

interface MatchIntelligenceChartsProps {
  snapshot: DemoBroadcastSnapshot;
}

export function MatchIntelligenceCharts({ snapshot }: MatchIntelligenceChartsProps) {
  const maxOverRuns = Math.max(12, ...snapshot.overSummaries.map((o) => o.runs));
  const chartHeight = 110;
  const barWidth = 14;
  const barGap = 8;
  const manhattanWidth = Math.max(320, snapshot.overSummaries.length * (barWidth + barGap));

  // Worm chart coords
  const wormWidth = 360;
  const wormHeight = 110;
  const maxCumRuns = Math.max(snapshot.target, snapshot.score, 100);
  const wormPoints = snapshot.overSummaries
    .map((o, idx) => {
      const x =
        snapshot.overSummaries.length <= 1
          ? 10
          : (idx / Math.max(1, snapshot.totalOvers - 1)) * (wormWidth - 20) + 10;
      const y = wormHeight - 10 - (o.cumulativeRuns / maxCumRuns) * (wormHeight - 22);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const targetY = wormHeight - 10 - (snapshot.target / maxCumRuns) * (wormHeight - 22);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-extrabold tracking-wide text-white uppercase">
          Match Intelligence
        </h2>
        <Badge variant="yellow">Simulated Demo Analytics</Badge>
      </div>

      {/* Top KPI Row: Partnership + Projected + Win Prob */}
      <div className="grid gap-4 md:grid-cols-3">
        {/* Partnership */}
        <div className="stadium-glass rounded-2xl p-4">
          <div className="flex items-center gap-2 text-[11px] font-bold tracking-wider text-emerald-400 uppercase">
            <Users className="h-3.5 w-3.5" />
            Current Partnership
          </div>
          <p className="mt-2 font-mono text-3xl font-black text-white tabular-nums">
            {snapshot.partnershipRuns}{' '}
            <span className="text-sm font-semibold text-slate-400">
              ({snapshot.partnershipBalls} balls)
            </span>
          </p>
          <p className="mt-1 truncate text-xs text-slate-400">
            {snapshot.striker.name} &amp; {snapshot.nonStriker.name}
          </p>
        </div>

        {/* Projected Score & Rates */}
        <div className="stadium-glass rounded-2xl p-4">
          <div className="flex items-center gap-2 text-[11px] font-bold tracking-wider text-emerald-400 uppercase">
            <TrendingUp className="h-3.5 w-3.5" />
            Projected Score (20 ov)
          </div>
          <p className="mt-2 font-mono text-3xl font-black text-white tabular-nums">
            {snapshot.projectedScore}
          </p>
          <p className="mt-1 font-mono text-xs text-slate-300 tabular-nums">
            CRR {snapshot.crr} · RRR {snapshot.rrr} · Target {snapshot.target}
          </p>
        </div>

        {/* Win Probability (Demo Model) */}
        <div className="stadium-glass rounded-2xl p-4">
          <div className="flex items-center justify-between text-[11px] font-bold tracking-wider text-emerald-400 uppercase">
            <span>Win Probability</span>
            <span className="text-[9px] text-yellow-300">Demo Model</span>
          </div>
          <div className="mt-2 flex items-baseline justify-between font-mono tabular-nums">
            <span className="text-xl font-black text-emerald-300">
              IND {snapshot.winProbabilityBatting}%
            </span>
            <span className="text-xl font-black text-slate-300">
              ENG {100 - snapshot.winProbabilityBatting}%
            </span>
          </div>
          <div className="mt-2.5 flex h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full bg-gradient-to-r from-emerald-500 to-lime-400 transition-all duration-500"
              style={{ width: `${snapshot.winProbabilityBatting}%` }}
            />
          </div>
        </div>
      </div>

      {/* SVG Charts Row */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Manhattan: Over-by-Over Runs */}
        <div className="stadium-glass rounded-2xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-xs font-bold tracking-wider text-white uppercase">
              <BarChart3 className="h-4 w-4 text-emerald-400" />
              Over-by-Over Scoring (Manhattan)
            </h3>
            <span className="text-[10px] text-rose-300">● Wicket</span>
          </div>
          <div className="overflow-x-auto">
            <svg
              viewBox={`0 0 ${manhattanWidth} ${chartHeight + 24}`}
              className="h-36 w-full min-w-[320px]"
              role="img"
              aria-label="Over-by-over runs bar chart"
            >
              {snapshot.overSummaries.map((over, idx) => {
                const h = Math.max(4, (over.runs / maxOverRuns) * chartHeight);
                const x = idx * (barWidth + barGap);
                const y = chartHeight - h;
                return (
                  <g key={over.overNumber}>
                    <rect
                      x={x}
                      y={y}
                      width={barWidth}
                      height={h}
                      rx={3}
                      fill={over.runs >= 12 ? '#facc15' : '#10b981'}
                      opacity={0.9}
                    />
                    {over.wickets > 0 && (
                      <circle cx={x + barWidth / 2} cy={Math.max(5, y - 6)} r={3.5} fill="#fb7185" />
                    )}
                    <text
                      x={x + barWidth / 2}
                      y={chartHeight + 14}
                      textAnchor="middle"
                      fontSize="9"
                      fill="#94a3b8"
                    >
                      {over.overNumber}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        {/* Worm: Cumulative Run Progression */}
        <div className="stadium-glass rounded-2xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-xs font-bold tracking-wider text-white uppercase">
              <TrendingUp className="h-4 w-4 text-emerald-400" />
              Run Progression (Worm)
            </h3>
            <span className="font-mono text-[10px] text-yellow-300">
              --- Target {snapshot.target}
            </span>
          </div>
          <svg
            viewBox={`0 0 ${wormWidth} ${wormHeight}`}
            className="h-36 w-full"
            role="img"
            aria-label="Cumulative run progression chart"
          >
            {/* Target reference line */}
            <line
              x1={10}
              x2={wormWidth - 10}
              y1={targetY}
              y2={targetY}
              stroke="#facc15"
              strokeWidth={1.2}
              strokeDasharray="4 4"
              opacity={0.75}
            />
            {/* Cumulative runs line */}
            {wormPoints && (
              <polyline
                fill="none"
                stroke="#34d399"
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={wormPoints}
              />
            )}
          </svg>
        </div>
      </div>
    </section>
  );
}
