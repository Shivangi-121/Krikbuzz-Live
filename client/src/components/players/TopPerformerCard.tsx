import { Award } from 'lucide-react';
import { Badge } from '../ui/Badge';
import { PlayerAvatar } from './PlayerAvatar';

interface TopPerformerCardProps {
  label: string;
  playerName: string;
  teamName: string;
  primaryStat: string;
  secondaryStat: string;
  imageUrl?: string | null;
}

export function TopPerformerCard({
  label,
  playerName,
  teamName,
  primaryStat,
  secondaryStat,
  imageUrl,
}: TopPerformerCardProps) {
  return (
    <div className="rounded-2xl border border-slate-800/90 bg-gradient-to-br from-[#0f1a30] to-[#091120] p-4 shadow-lg">
      <div className="flex items-center justify-between gap-2">
        <Badge variant="green">
          <Award className="h-3 w-3" />
          {label}
        </Badge>
        <span className="truncate text-[11px] font-medium text-slate-400">{teamName}</span>
      </div>

      <div className="mt-3 flex items-center gap-3">
        <PlayerAvatar name={playerName} imageUrl={imageUrl} size="lg" />
        <div className="min-w-0">
          <p className="truncate text-base font-extrabold text-white">{playerName}</p>
          <p className="font-mono text-lg font-black text-yellow-300 tabular-nums">
            {primaryStat}
          </p>
          <p className="font-mono text-[11px] text-slate-400 tabular-nums">{secondaryStat}</p>
        </div>
      </div>
    </div>
  );
}
