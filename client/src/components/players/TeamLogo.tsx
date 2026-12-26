import { useState } from 'react';

interface TeamLogoProps {
  name: string;
  code: string;
  logoUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES: Record<NonNullable<TeamLogoProps['size']>, string> = {
  sm: 'h-7 w-7 text-[10px]',
  md: 'h-10 w-10 text-xs',
  lg: 'h-14 w-14 text-sm',
};

/**
 * Renders an official provider team logo with lazy loading and a graceful
 * initials-based fallback when the logo URL is missing or fails to load.
 */
export function TeamLogo({ name, code, logoUrl, size = 'md' }: TeamLogoProps) {
  const [failed, setFailed] = useState(false);

  if (logoUrl && !failed) {
    return (
      <img
        src={logoUrl}
        alt={`${name} logo`}
        loading="lazy"
        onError={() => setFailed(true)}
        className={`${SIZE_CLASSES[size]} shrink-0 rounded-full bg-slate-900 object-contain p-0.5 ring-1 ring-slate-700/80`}
      />
    );
  }

  return (
    <div
      aria-label={`${name} initials`}
      className={`${SIZE_CLASSES[size]} flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-emerald-500/20 to-slate-800 font-mono font-bold text-emerald-300 ring-1 ring-emerald-500/30`}
    >
      {code.slice(0, 3).toUpperCase()}
    </div>
  );
}
