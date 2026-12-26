import type { DemoComputedBall } from '../../data/demoBroadcastMatch';

interface CurrentOverStripProps {
  balls: DemoComputedBall[];
  overNumber: number;
}

function getDeliveryChipClass(ball: DemoComputedBall): string {
  if (ball.isWicket) {
    return 'border-rose-400/70 bg-rose-500/25 text-rose-200 shadow-[0_0_14px_rgba(244,63,94,0.35)]';
  }
  if (ball.batterRuns === 6) {
    return 'border-yellow-300/80 bg-yellow-400/25 text-yellow-200 shadow-[0_0_14px_rgba(250,204,21,0.35)]';
  }
  if (ball.batterRuns === 4) {
    return 'border-emerald-400/80 bg-emerald-500/25 text-emerald-200 shadow-[0_0_14px_rgba(52,211,153,0.35)]';
  }
  if (ball.extraType === 'WIDE' || ball.extraType === 'NO_BALL') {
    return 'border-amber-400/60 bg-amber-500/20 text-amber-200';
  }
  if (ball.totalRuns === 0) {
    return 'border-slate-600/80 bg-slate-900/80 text-slate-300';
  }
  return 'border-emerald-500/35 bg-black/50 text-white';
}

export function CurrentOverStrip({ balls, overNumber }: CurrentOverStripProps) {
  const legalCount = balls.filter((b) => b.isLegal).length;
  const remainingSlots = Math.max(0, 6 - legalCount);

  return (
    <div className="stadium-score-well flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3">
      <div className="flex items-center gap-2">
        <span className="font-mono text-[11px] font-bold tracking-widest text-emerald-400 uppercase">
          Over {overNumber}
        </span>
        <span className="text-[11px] text-slate-400">This Over</span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {balls.map((ball) => (
          <span
            key={ball.seq}
            title={`Over ${ball.overNumber}.${ball.ballInOver} · ${ball.batterName} — ${ball.commentary}`}
            className={`animate-ball-in flex h-9 min-w-9 items-center justify-center rounded-full border px-2 font-mono text-xs font-black tabular-nums ${getDeliveryChipClass(
              ball
            )}`}
          >
            {ball.label}
          </span>
        ))}
        {Array.from({ length: remainingSlots }).map((_, idx) => (
          <span
            key={`empty-${idx}`}
            aria-hidden="true"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-dashed border-slate-700/80 bg-black/25 text-[10px] text-slate-600"
          >
            •
          </span>
        ))}
      </div>
    </div>
  );
}
