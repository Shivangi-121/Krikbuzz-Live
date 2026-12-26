import type { NormalizedTeam } from '../../types/cricket';
import { TeamLogo } from '../players/TeamLogo';

interface TeamIdentityProps {
  team: NormalizedTeam;
  align?: 'left' | 'right';
}

/**
 * Displays team logo/flag, team name, and verified captain label when available.
 * Never invents or guesses a captain name.
 */
export function TeamIdentity({ team, align = 'left' }: TeamIdentityProps) {
  const isRight = align === 'right';
  const captainName = team.captain?.name ?? null;

  return (
    <div
      className={`flex min-w-0 flex-col gap-1.5 ${
        isRight ? 'items-start md:items-end md:text-right' : 'items-start text-left'
      }`}
    >
      <div
        className={`flex min-w-0 items-center gap-2 ${
          isRight ? 'md:flex-row-reverse' : 'flex-row'
        }`}
      >
        <TeamLogo name={team.name} code={team.code} logoUrl={team.logoUrl} size="sm" />
        <span className="truncate text-base font-black tracking-tight text-white sm:text-lg">
          {team.name}
        </span>
      </div>

      {captainName ? (
        <div className="space-y-0.5 leading-tight">
          <p className="text-[9px] font-bold tracking-[0.2em] text-emerald-400 uppercase">
            Captain
          </p>
          <p className="truncate text-xs font-semibold text-slate-200">{captainName}</p>
        </div>
      ) : (
        <p className="text-[10px] font-medium text-slate-400/90">
          Captain info unavailable
        </p>
      )}
    </div>
  );
}
