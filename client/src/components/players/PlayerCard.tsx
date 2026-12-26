import { PlayerAvatar } from './PlayerAvatar';

interface PlayerCardProps {
  name: string;
  team?: string;
  role?: string | null;
  statLabel?: string;
  statValue?: string;
  imageUrl?: string | null;
}

export function PlayerCard({
  name,
  team,
  role,
  statLabel,
  statValue,
  imageUrl,
}: PlayerCardProps) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800/90 bg-slate-900/60 p-3 transition hover:border-emerald-500/40">
      <div className="flex min-w-0 items-center gap-3">
        <PlayerAvatar name={name} imageUrl={imageUrl} size="md" />
        <div className="min-w-0">
          <p className="truncate text-sm font-bold text-white">{name}</p>
          {(team || role) && (
            <p className="truncate text-[11px] text-slate-400">
              {[team, role].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
      </div>

      {statValue && (
        <div className="shrink-0 text-right font-mono tabular-nums">
          <p className="text-sm font-bold text-emerald-300">{statValue}</p>
          {statLabel && <p className="text-[10px] text-slate-500 uppercase">{statLabel}</p>}
        </div>
      )}
    </div>
  );
}
