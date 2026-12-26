import { UserRound } from 'lucide-react';
import { useState } from 'react';
import type { NormalizedCaptain, NormalizedTeam } from '../../types/cricket';

interface CaptainPortraitProps {
  team: NormalizedTeam;
  captain?: NormalizedCaptain | null;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Prominent broadcast-style captain portrait with emerald border glow and lazy loading.
 *
 * Rules:
 * - Never substitutes a team flag for a player portrait.
 * - Shows verified captain photo when `captain.imageUrl` is valid.
 * - Shows styled player initials placeholder when captain is verified but photo is missing/broken.
 * - Shows neutral silhouette placeholder when no captain information is available from providers.
 */
export function CaptainPortrait({ team, captain }: CaptainPortraitProps) {
  const [imageFailed, setImageFailed] = useState(false);

  const showCaptainPhoto = Boolean(captain?.imageUrl && !imageFailed);

  return (
    <div className="group relative h-24 w-24 shrink-0 overflow-hidden rounded-2xl border border-emerald-400/35 bg-gradient-to-b from-emerald-950/60 to-black/75 shadow-[0_0_24px_rgba(16,185,129,0.2)] transition duration-200 hover:border-emerald-300/60 sm:h-28 sm:w-28">
      {showCaptainPhoto && captain?.imageUrl ? (
        <img
          src={captain.imageUrl}
          alt={`${captain.name} (${team.name} captain)`}
          loading="lazy"
          onError={() => setImageFailed(true)}
          className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
        />
      ) : captain ? (
        <div
          aria-label={`${captain.name} placeholder portrait`}
          className="flex h-full w-full flex-col items-center justify-center gap-1 bg-gradient-to-b from-emerald-900/40 to-black/70 px-1 text-center"
        >
          <span className="font-mono text-2xl font-black tracking-tight text-emerald-300">
            {getInitials(captain.name)}
          </span>
          <span className="line-clamp-2 text-[9px] font-semibold leading-tight text-slate-300">
            {captain.name}
          </span>
        </div>
      ) : (
        <div
          aria-label={`${team.name} captain portrait unavailable`}
          className="flex h-full w-full flex-col items-center justify-center gap-1 text-slate-400"
        >
          <UserRound className="h-10 w-10 text-emerald-400/55" />
          <span className="font-mono text-[9px] font-bold tracking-widest text-slate-400 uppercase">
            No Photo
          </span>
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-5 bg-gradient-to-t from-black/55 to-transparent" />
    </div>
  );
}
