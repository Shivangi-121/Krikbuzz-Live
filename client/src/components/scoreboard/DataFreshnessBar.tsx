import { AlertTriangle, Clock, Database, Radio } from 'lucide-react';
import type { CricketDataStatusDTO } from '../../types/cricket';
import { Badge } from '../ui/Badge';

interface DataFreshnessBarProps {
  status: CricketDataStatusDTO | null;
}

export function DataFreshnessBar({ status }: DataFreshnessBarProps) {
  if (!status) return null;

  const formattedSync = status.lastSuccessfulSyncAt
    ? new Date(status.lastSuccessfulSyncAt).toLocaleTimeString()
    : 'Never';

  const sourceBadge =
    status.providerStatus === 'UNCONFIGURED'
      ? { label: 'Provider Unconfigured', variant: 'yellow' as const }
      : status.isStale
      ? { label: 'Stale Cached Data', variant: 'yellow' as const }
      : status.providerStatus === 'ERROR' || status.providerStatus === 'RATE_LIMITED'
      ? {
          label: status.providerStatus === 'RATE_LIMITED' ? 'Rate Limited' : 'Provider Error',
          variant: 'red' as const,
        }
      : { label: `Source: ${status.provider}`, variant: 'green' as const };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800/80 bg-[#0b1324]/80 px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <Badge variant={sourceBadge.variant}>
            <Radio className="h-3 w-3" />
            {sourceBadge.label}
          </Badge>
          <span className="inline-flex items-center gap-1.5 text-slate-400">
            <Database className="h-3.5 w-3.5 text-slate-500" />
            {status.liveMatchCount} live {status.liveMatchCount === 1 ? 'match' : 'matches'}
          </span>
          {status.demoFallbackActive && (
            <Badge variant="yellow">Demo Fallback Active</Badge>
          )}
        </div>

        <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate-400">
          <Clock className="h-3.5 w-3.5 text-slate-500" />
          <span>Last sync: {formattedSync}</span>
        </div>
      </div>

      {(status.isStale ||
        status.providerStatus === 'ERROR' ||
        status.providerStatus === 'RATE_LIMITED') &&
        status.errorMessage && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>
              {status.isStale
                ? `Showing last successfully fetched live scores (stale data). ${status.errorMessage}`
                : status.errorMessage}
            </span>
          </div>
        )}
    </div>
  );
}
