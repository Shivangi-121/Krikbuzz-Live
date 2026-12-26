import { Bookmark } from 'lucide-react';
import { type MouseEvent } from 'react';
import { useFavoritesStore } from '../../store/useFavoritesStore';

interface FavoriteButtonProps {
  externalId: string;
  title: string;
  teamAName: string;
  teamBName: string;
  format?: string | null;
  size?: 'sm' | 'md';
  showLabel?: boolean;
}

export function FavoriteButton({
  externalId,
  title,
  teamAName,
  teamBName,
  format = null,
  size = 'sm',
  showLabel = false,
}: FavoriteButtonProps) {
  const isFav = useFavoritesStore((s) =>
    s.favorites.some((item) => item.externalId === externalId)
  );
  const toggleFavorite = useFavoritesStore((s) => s.toggleFavorite);

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    toggleFavorite({ externalId, title, teamAName, teamBName, format });
  };

  const sizeClass =
    size === 'md'
      ? showLabel
        ? 'min-h-[38px] px-3.5 py-2 text-xs'
        : 'h-9 w-9'
      : showLabel
        ? 'min-h-[32px] px-2.5 py-1 text-[11px]'
        : 'h-8 w-8';

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-pressed={isFav}
      aria-label={isFav ? `Remove ${title} from saved matches` : `Save ${title} to favourites`}
      title={isFav ? 'Saved locally in this browser (click to remove)' : 'Save to favourites (local browser)'}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${sizeClass} ${
        isFav
          ? 'border-amber-400/50 bg-amber-400/15 text-amber-300 hover:bg-amber-400/25'
          : 'border-slate-700/80 bg-black/35 text-slate-300 hover:border-emerald-400/50 hover:text-emerald-200'
      }`}
    >
      <Bookmark className={`h-3.5 w-3.5 ${isFav ? 'fill-current' : ''}`} />
      {showLabel && <span>{isFav ? 'Saved' : 'Save'}</span>}
    </button>
  );
}
