import { Flame, Sparkles, Zap } from 'lucide-react';
import type { DemoComputedBall } from '../../data/demoBroadcastMatch';

interface BroadcastAlertBannerProps {
  ball: DemoComputedBall | null;
}

/**
 * Displays a tasteful, auto-animating broadcast banner for FOUR, SIX, WICKET, or NEW OVER events.
 * Respects prefers-reduced-motion via CSS.
 */
export function BroadcastAlertBanner({ ball }: BroadcastAlertBannerProps) {
  if (!ball) return null;

  let config: { label: string; sub: string; classes: string; icon: typeof Sparkles } | null = null;

  if (ball.isWicket) {
    config = {
      label: 'WICKET!',
      sub: ball.wicketText ?? 'Crucial breakthrough!',
      classes:
        'border-rose-400/60 bg-rose-950/90 text-rose-200 shadow-[0_0_32px_rgba(244,63,94,0.4)]',
      icon: Zap,
    };
  } else if (ball.batterRuns === 6) {
    config = {
      label: 'MAXIMUM · SIX!',
      sub: `${ball.batterName} launches it into the stands!`,
      classes:
        'border-yellow-300/70 bg-amber-950/90 text-yellow-200 shadow-[0_0_32px_rgba(250,204,21,0.38)]',
      icon: Flame,
    };
  } else if (ball.batterRuns === 4) {
    config = {
      label: 'BOUNDARY · FOUR!',
      sub: `${ball.batterName} races it to the rope!`,
      classes:
        'border-emerald-400/70 bg-emerald-950/90 text-emerald-200 shadow-[0_0_32px_rgba(52,211,153,0.35)]',
      icon: Sparkles,
    };
  } else if (ball.isEndOfOver) {
    config = {
      label: `END OF OVER ${ball.overNumber + 1}`,
      sub: 'New bowler stepping up for the next over',
      classes: 'border-emerald-400/40 bg-[#051a11]/90 text-emerald-200',
      icon: Sparkles,
    };
  }

  if (!config) return null;
  const Icon = config.icon;

  return (
    <div
      key={`${ball.seq}-${config.label}`}
      role="status"
      aria-live="polite"
      className={`animate-broadcast-pop flex items-center justify-center gap-3 rounded-2xl border px-5 py-3 backdrop-blur-md ${config.classes}`}
    >
      <Icon className="h-5 w-5 shrink-0" />
      <span className="font-mono text-sm font-black tracking-widest uppercase sm:text-base">
        {config.label}
      </span>
      <span className="hidden text-xs font-medium opacity-90 sm:inline">{config.sub}</span>
    </div>
  );
}
