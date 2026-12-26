import { Check, Share2 } from 'lucide-react';
import { useState } from 'react';

interface ShareMatchButtonProps {
  title: string;
  url?: string;
}

export function ShareMatchButton({ title, url }: ShareMatchButtonProps) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle');

  const handleShare = async () => {
    const shareUrl = url ?? (typeof window !== 'undefined' ? window.location.href : '');
    if (!shareUrl) return;

    // Prefer Web Share API when supported (mobile & modern browsers).
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `${title} — Krikbuzz Live`,
          text: `Follow live scores for ${title} on Krikbuzz Live`,
          url: shareUrl,
        });
        return;
      } catch (err) {
        // Ignore user cancel silently; fall back to clipboard on unsupported/other errors.
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }

    // Clipboard fallback
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(shareUrl);
        setStatus('copied');
        window.setTimeout(() => setStatus('idle'), 2200);
        return;
      } catch {
        setStatus('error');
        window.setTimeout(() => setStatus('idle'), 2200);
        return;
      }
    }

    setStatus('error');
    window.setTimeout(() => setStatus('idle'), 2200);
  };

  return (
    <button
      type="button"
      onClick={() => void handleShare()}
      aria-label={`Share ${title}`}
      className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
        status === 'copied'
          ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
          : status === 'error'
            ? 'border-rose-400/50 bg-rose-500/15 text-rose-200'
            : 'border-slate-700/80 bg-black/35 text-slate-200 hover:border-emerald-400/50 hover:text-emerald-200'
      }`}
    >
      {status === 'copied' ? (
        <>
          <Check className="h-3.5 w-3.5" />
          <span>Link Copied</span>
        </>
      ) : status === 'error' ? (
        <>
          <Share2 className="h-3.5 w-3.5" />
          <span>Copy Failed</span>
        </>
      ) : (
        <>
          <Share2 className="h-3.5 w-3.5" />
          <span>Share</span>
        </>
      )}
    </button>
  );
}
