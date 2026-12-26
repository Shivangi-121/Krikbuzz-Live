import { create } from 'zustand';

const STORAGE_KEY = 'krikbuzz:favorite-matches:v1';

export interface FavoriteMatchSummary {
  externalId: string;
  title: string;
  teamAName: string;
  teamBName: string;
  format: string | null;
  savedAt: string;
}

function loadInitialFavorites(): FavoriteMatchSummary[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is FavoriteMatchSummary =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as FavoriteMatchSummary).externalId === 'string' &&
        typeof (item as FavoriteMatchSummary).title === 'string'
    );
  } catch {
    return [];
  }
}

function persistFavorites(items: FavoriteMatchSummary[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota or private-mode errors safely.
  }
}

interface FavoritesState {
  favorites: FavoriteMatchSummary[];
  isFavorite: (externalId: string) => boolean;
  toggleFavorite: (match: Omit<FavoriteMatchSummary, 'savedAt'>) => void;
  removeFavorite: (externalId: string) => void;
}

/**
 * Local-only favourite matches store (persisted in browser localStorage).
 * Does not claim cross-device sync without a dedicated backend endpoint.
 */
export const useFavoritesStore = create<FavoritesState>((set, get) => ({
  favorites: loadInitialFavorites(),

  isFavorite: (externalId) =>
    get().favorites.some((item) => item.externalId === externalId),

  toggleFavorite: (match) => {
    const current = get().favorites;
    const exists = current.some((item) => item.externalId === match.externalId);
    const next = exists
      ? current.filter((item) => item.externalId !== match.externalId)
      : [{ ...match, savedAt: new Date().toISOString() }, ...current].slice(0, 20);
    persistFavorites(next);
    set({ favorites: next });
  },

  removeFavorite: (externalId) => {
    const next = get().favorites.filter((item) => item.externalId !== externalId);
    persistFavorites(next);
    set({ favorites: next });
  },
}));
