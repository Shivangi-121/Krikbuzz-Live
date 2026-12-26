import { ChevronDown } from 'lucide-react';
import type { MatchSummary } from '../../types/match';

interface MatchSelectorProps {
  matches: MatchSummary[];
  selectedId: string;
  onChange: (matchId: string) => void;
  loading?: boolean;
  label?: string;
}

export function MatchSelector({
  matches,
  selectedId,
  onChange,
  loading = false,
  label = 'Select Match',
}: MatchSelectorProps) {
  return (
    <div className="flex w-full min-w-0 max-w-full flex-col gap-1 sm:w-auto sm:min-w-[260px]">
      <label
        htmlFor="match-selector"
        className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300/90"
      >
        {label}
      </label>
      <div className="relative">
        <select
          id="match-selector"
          value={selectedId}
          disabled={loading || matches.length === 0}
          onChange={(e) => onChange(e.target.value)}
          className="w-full appearance-none rounded-xl border border-emerald-400/25 bg-slate-950/80 py-2.5 pl-3.5 pr-9 text-sm font-medium text-white focus:border-emerald-400 focus:outline-none disabled:opacity-60"
        >
          {matches.length === 0 ? (
            <option value="">{loading ? 'Loading matches...' : 'No matches available'}</option>
          ) : (
            matches.map((match) => (
              <option key={match.id} value={match.id} className="bg-slate-950 text-white">
                {match.title} ({match.status})
              </option>
            ))
          )}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-emerald-400" />
      </div>
    </div>
  );
}
