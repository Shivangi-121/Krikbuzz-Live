import { RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useConnectionStore } from '../../store/useConnectionStore';
import type { BackendConnectionStatus } from '../../types/health';

interface StatusConfig {
  label: string;
  dotClass: string;
  pillClass: string;
}

const STATUS_MAP: Record<BackendConnectionStatus, StatusConfig> = {
  connected: {
    label: 'Connected',
    dotClass: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]',
    pillClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  },
  connecting: {
    label: 'Connecting',
    dotClass: 'bg-yellow-400 animate-pulse',
    pillClass: 'border-yellow-400/30 bg-yellow-400/10 text-yellow-300',
  },
  disconnected: {
    label: 'Disconnected',
    dotClass: 'bg-rose-500',
    pillClass: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  },
};

export function ConnectionStatus() {
  const { status, lastCheckedAt, checkHealth } = useConnectionStore();
  const config = STATUS_MAP[status];

  return (
    <div className="flex items-center gap-2">
      <div
        className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${config.pillClass}`}
        title={lastCheckedAt ? `Backend API status (checked at ${lastCheckedAt})` : 'Backend API status'}
      >
        <span className={`h-2 w-2 rounded-full ${config.dotClass}`} />
        {status === 'disconnected' ? (
          <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>{config.label}</span>
      </div>

      <button
        type="button"
        onClick={() => void checkHealth()}
        disabled={status === 'connecting'}
        aria-label="Re-check backend connection"
        title="Re-check backend health"
        className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-slate-700/80 bg-slate-900/80 text-slate-300 transition hover:border-emerald-500/50 hover:text-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${status === 'connecting' ? 'animate-spin' : ''}`} />
      </button>
    </div>
  );
}
