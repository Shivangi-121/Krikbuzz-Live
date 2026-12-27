import { MessageSquareText, Sparkles } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type {
  AICommentaryEvent,
  AICommentaryLanguage,
  NormalizedCommentary,
  NormalizedCommentaryEvent,
} from '../../types/cricket';
import { Badge } from '../ui/Badge';

interface CommentaryTimelineProps {
  commentary: NormalizedCommentary | null;
  aiCommentary?: AICommentaryEvent[];
  aiLoading?: boolean;
}

const LANGUAGE_LABELS: Record<AICommentaryLanguage, string> = {
  english: 'English',
  hindi: 'हिंदी',
  hinglish: 'Hinglish',
};

function getAIEventBadgeClass(eventType: string): string {
  if (eventType === 'WICKET') return 'border-rose-500/50 bg-rose-500/20 text-rose-300';
  if (eventType === 'SIX') return 'border-yellow-400/60 bg-yellow-400/20 text-yellow-300';
  if (eventType === 'FOUR') return 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300';
  return 'border-slate-700 bg-slate-800/80 text-slate-200';
}

function getEventBadge(event: NormalizedCommentaryEvent): {
  label: string;
  className: string;
} {
  if (event.isWicket) {
    return {
      label: 'WICKET',
      className: 'border-rose-500/50 bg-rose-500/20 text-rose-300',
    };
  }
  if (event.isSix) {
    return {
      label: 'SIX',
      className: 'border-yellow-400/60 bg-yellow-400/20 text-yellow-300',
    };
  }
  if (event.isFour) {
    return {
      label: 'FOUR',
      className: 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300',
    };
  }
  const total = event.runs + event.extraRuns;
  if (total === 0) {
    return {
      label: 'DOT BALL',
      className: 'border-slate-700 bg-slate-800/80 text-slate-300',
    };
  }
  return {
    label: total === 1 ? '1 RUN' : `${total} RUNS`,
    className: 'border-slate-700 bg-slate-800/90 text-slate-100',
  };
}

/**
 * Ball-by-ball commentary timeline with innings/over separators,
 * distinct event badges, source labels, and smart auto-scroll.
 */
export function CommentaryTimeline({
  commentary,
  aiCommentary = [],
  aiLoading = false,
}: CommentaryTimelineProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wasNearBottomRef = useRef(true);

  const handleScroll = () => {
    const el = containerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    wasNearBottomRef.current = distanceFromBottom < 80;
  };

  useEffect(() => {
    const el = containerRef.current;
    if (el && wasNearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [commentary?.events.length, aiCommentary.length]);

  const hasOfficial = Boolean(commentary && commentary.available && commentary.events.length > 0);
  const hasAI = aiCommentary.length > 0;

  if (!hasOfficial && !hasAI && !aiLoading) {
    return (
      <div className="stadium-glass rounded-2xl p-8 text-center">
        <MessageSquareText className="mx-auto h-8 w-8 text-slate-600" />
        <p className="mt-3 text-sm font-semibold text-slate-200">
          {commentary?.message ?? 'Ball-by-ball commentary is currently unavailable.'}
        </p>
        <p className="mt-1 text-xs text-slate-500">
          Krikbuzz Live never invents broadcaster commentary or fake delivery events when the provider does not supply them.
        </p>
      </div>
    );
  }

  let lastOverKey = '';

  return (
    <div className="space-y-4">
      {hasOfficial && commentary && (
        <div className="stadium-glass rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <MessageSquareText className="h-4 w-4 text-emerald-400" />
              <h2 className="text-base font-bold text-white">Ball-by-Ball Commentary</h2>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="green">Official Provider: {commentary.provider}</Badge>
              <span className="font-mono text-[11px] text-slate-400">
                Updated {new Date(commentary.lastSyncedAt).toLocaleTimeString()}
              </span>
            </div>
          </div>

          <div
            ref={containerRef}
            onScroll={handleScroll}
            className="mt-3 max-h-[520px] space-y-2 overflow-y-auto pr-1"
          >
            {commentary.events.map((event) => {
              const overKey = `${event.inningsNumber}-${event.overNumber}`;
              const showSeparator = overKey !== lastOverKey;
              lastOverKey = overKey;
              const badge = getEventBadge(event);

              return (
                <div key={event.externalEventId} className="space-y-2">
                  {showSeparator && (
                    <div className="flex items-center gap-2 pt-2 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                      <span>
                        Innings {event.inningsNumber} · Over {event.overNumber + 1}
                      </span>
                      <div className="h-px flex-1 bg-slate-800" />
                    </div>
                  )}

                  <div
                    className={`flex items-start gap-3 rounded-xl border p-3 ${
                      event.isWicket
                        ? 'border-rose-500/30 bg-rose-500/5'
                        : event.isSix || event.isFour
                          ? 'border-emerald-500/25 bg-emerald-500/5'
                          : 'border-slate-800/80 bg-slate-900/50'
                    }`}
                  >
                    <span className="mt-0.5 w-10 shrink-0 font-mono text-xs font-bold text-slate-400 tabular-nums">
                      {event.overNumber}.{event.ballInOver}
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        {event.commentarySource === 'provider' && (
                          <span className="text-[10px] font-medium text-slate-500">Provider</span>
                        )}
                        {event.timestamp && (
                          <span className="font-mono text-[10px] text-slate-500">
                            {new Date(event.timestamp).toLocaleTimeString()}
                          </span>
                        )}
                      </div>
                      <p className="text-xs leading-relaxed text-slate-200">
                        {event.commentary ?? 'No commentary text supplied for this delivery.'}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-3 flex items-center gap-1.5 border-t border-slate-800/80 pt-3 text-[11px] text-slate-500">
            <Sparkles className="h-3.5 w-3.5 text-emerald-500/70" />
            AI-generated commentary is stored separately and never mixed with official text.
          </div>
        </div>
      )}

      {(hasAI || aiLoading) && (
        <div className="stadium-glass rounded-2xl border border-emerald-400/20 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-300" />
              <h2 className="text-base font-bold text-white">AI-Generated Commentary</h2>
            </div>
            <Badge variant="yellow">AI Generated · Gemini</Badge>
          </div>

          {aiLoading && !hasAI ? (
            <p
              role="status"
              aria-live="polite"
              className="py-6 text-center text-xs text-slate-400"
            >
              Loading verified AI commentary…
            </p>
          ) : (
            <div
              role="log"
              aria-live="polite"
              aria-label="AI-generated commentary feed"
              className="mt-3 max-h-[420px] space-y-2 overflow-y-auto pr-1"
            >
              {aiCommentary.map((item) => (
                <div
                  key={item.eventKey}
                  className="flex items-start gap-3 rounded-xl border border-slate-800/80 bg-slate-900/55 p-3"
                >
                  <span className="mt-0.5 w-14 shrink-0 font-mono text-[11px] font-bold text-slate-400 tabular-nums">
                    Inn {item.inningsNumber} {item.overNumber}.{item.ballNumber}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${getAIEventBadgeClass(
                          item.eventType
                        )}`}
                      >
                        {item.eventType}
                      </span>
                      <span className="rounded-md border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                        {LANGUAGE_LABELS[item.language] ?? item.language}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">
                        {new Date(item.createdAt).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-slate-100">{item.text}</p>
                  </div>
                </div>
              ))}
            </div>
          )}

          <p className="mt-3 border-t border-slate-800/80 pt-2.5 text-[11px] text-slate-500">
            Strictly validated against verified delivery events. Never mixed with official provider text.
          </p>
        </div>
      )}
    </div>
  );
}
