import { useState } from 'react';

interface PlayerAvatarProps {
  name: string;
  imageUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES: Record<NonNullable<PlayerAvatarProps['size']>, string> = {
  sm: 'h-8 w-8 text-[10px]',
  md: 'h-10 w-10 text-xs',
  lg: 'h-14 w-14 text-sm',
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Displays a verified provider cricketer photo with lazy loading.
 * Falls back gracefully to an initials avatar when no licensed image URL is available.
 */
export function PlayerAvatar({ name, imageUrl, size = 'md' }: PlayerAvatarProps) {
  const [failed, setFailed] = useState(false);

  if (imageUrl && !failed) {
    return (
      <img
        src={imageUrl}
        alt={name}
        loading="lazy"
        onError={() => setFailed(true)}
        className={`${SIZE_CLASSES[size]} shrink-0 rounded-full object-cover ring-1 ring-slate-700`}
      />
    );
  }

  return (
    <div
      aria-label={`${name} avatar`}
      className={`${SIZE_CLASSES[size]} flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-slate-700 to-slate-900 font-mono font-bold text-slate-200 ring-1 ring-slate-700`}
    >
      {getInitials(name)}
    </div>
  );
}
