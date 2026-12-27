import { Lock, MessageSquare, Send, ShieldAlert, Wifi, WifiOff } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { Badge } from '../components/ui/Badge';
import { MatchSelector } from '../components/ui/MatchSelector';
import { extractApiError } from '../services/api';
import {
  fetchChatHistory,
  postChatMessage,
  type ChatMessageItem,
} from '../services/communityService';
import { fetchMatches } from '../services/matchService';
import { useAuthStore } from '../store/useAuthStore';
import type { MatchSummary } from '../types/match';

const SOCKET_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

export function FanZonePage() {
  const { user, openAuthModal } = useAuthStore();
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState('');
  const [matchesLoading, setMatchesLoading] = useState(true);

  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<'moderation' | 'ratelimit' | 'general'>('general');
  const [socketStatus, setSocketStatus] = useState<'connected' | 'connecting' | 'offline'>(
    'connecting'
  );
  const socketRef = useRef<Socket | null>(null);

  const loadMatches = useCallback(async () => {
    setMatchesLoading(true);
    try {
      const data = await fetchMatches();
      setMatches(data.matches);
      setSelectedMatchId((prev) => {
        if (prev && data.matches.some((m) => m.id === prev)) return prev;
        const preferred = data.matches.find((m) => m.status === 'LIVE') ?? data.matches[0];
        return preferred?.id ?? '';
      });
    } catch (err) {
      const { message } = extractApiError(err, 'Unable to load matches.');
      setErrorKind('general');
      setError(message);
    } finally {
      setMatchesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  // Load persisted chat history for authenticated users
  useEffect(() => {
    if (!user || !selectedMatchId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    setLoadingMessages(true);
    setError(null);
    fetchChatHistory(selectedMatchId)
      .then((list) => {
        if (!cancelled) setMessages(list);
      })
      .catch((err) => {
        if (!cancelled) {
          const { message } = extractApiError(err, 'Unable to load chat history.');
          setErrorKind('general');
          setError(message);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingMessages(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, selectedMatchId]);

  // Subscribe to realtime chat:message events over Socket.IO
  useEffect(() => {
    if (!selectedMatchId) return;
    setSocketStatus('connecting');
    const socket = io(SOCKET_URL, {
      transports: ['websocket', 'polling'],
      query: { matchId: selectedMatchId },
    });
    socketRef.current = socket;

    socket.on('connect', () => setSocketStatus('connected'));
    socket.on('disconnect', () => setSocketStatus('offline'));
    socket.on('connect_error', () => setSocketStatus('offline'));
    socket.on('chat:message', (envelope: { payload?: ChatMessageItem }) => {
      const incoming = envelope?.payload;
      if (!incoming || incoming.matchId !== selectedMatchId) return;
      setMessages((prev) =>
        prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]
      );
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [selectedMatchId]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!user || !selectedMatchId || !trimmed || sending) return;

    setSending(true);
    setError(null);
    try {
      const saved = await postChatMessage(selectedMatchId, trimmed);
      setMessages((prev) => (prev.some((m) => m.id === saved.id) ? prev : [...prev, saved]));
      setText('');
    } catch (err) {
      const { status, message } = extractApiError(err, 'Message could not be sent.');
      if (status === 401) {
        setErrorKind('general');
        setError('Your session expired or is invalid. Please sign in again to send messages.');
      } else if (status === 422) {
        setErrorKind('moderation');
        setError(`Blocked by moderation: ${message}`);
      } else if (status === 429) {
        setErrorKind('ratelimit');
        setError(message);
      } else {
        setErrorKind('general');
        setError(message);
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2">
            <Badge variant="green">
              <MessageSquare className="h-3 w-3" />
              Moderated Fan Zone
            </Badge>
            <Badge
              variant={
                socketStatus === 'connected'
                  ? 'green'
                  : socketStatus === 'connecting'
                    ? 'yellow'
                    : 'slate'
              }
            >
              {socketStatus === 'connected' ? (
                <Wifi className="h-3 w-3" />
              ) : (
                <WifiOff className="h-3 w-3" />
              )}
              {socketStatus === 'connected'
                ? 'Live'
                : socketStatus === 'connecting'
                  ? 'Connecting'
                  : 'Offline'}
            </Badge>
          </div>
          <h1 className="text-3xl font-black tracking-tight text-white sm:text-4xl">Fan Zone</h1>
          <p className="mt-1 text-sm text-slate-300">
            Real-time match chat · Max 5 messages / 10 seconds · AI & rule-based moderation.
          </p>
        </div>

        <MatchSelector
          matches={matches}
          selectedId={selectedMatchId}
          onChange={setSelectedMatchId}
          loading={matchesLoading}
        />
      </div>

      <div className="stadium-glass flex min-h-[460px] flex-col overflow-hidden rounded-2xl border border-emerald-400/20">
        {!user ? (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-300">
              <Lock className="h-6 w-6" />
            </div>
            <h2 className="text-lg font-bold text-white">Sign in to join the conversation</h2>
            <p className="mt-1 max-w-md text-sm text-slate-400">
              Fan Zone chat requires authentication to protect fans with per-user moderation and
              distributed rate limits.
            </p>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className="rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-emerald-400"
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => openAuthModal('signup')}
                className="rounded-xl border border-emerald-400/35 px-5 py-2.5 text-sm font-semibold text-emerald-200 transition hover:bg-emerald-500/15"
              >
                Create Account
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex-1 space-y-3 overflow-y-auto p-5">
              {loadingMessages ? (
                <p className="py-12 text-center text-sm text-slate-400">Loading chat history...</p>
              ) : messages.length === 0 ? (
                <p className="py-12 text-center text-sm text-slate-400">
                  No messages yet for this match. Start the discussion!
                </p>
              ) : (
                messages.map((msg) => {
                  const mine = msg.userId === user.id;
                  const initials = msg.userName
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((w) => w[0]?.toUpperCase() ?? '')
                    .join('');
                  return (
                    <div
                      key={msg.id}
                      className={`flex items-start gap-2.5 ${
                        mine ? 'ml-auto max-w-[88%] flex-row-reverse' : 'mr-auto max-w-[88%]'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-black ${
                          mine
                            ? 'bg-emerald-500/30 text-emerald-200 ring-1 ring-emerald-400/40'
                            : 'bg-slate-800 text-slate-200 ring-1 ring-slate-700'
                        }`}
                      >
                        {initials || '?'}
                      </span>
                      <div
                        className={`min-w-0 flex-1 rounded-2xl border px-3.5 py-2.5 ${
                          mine
                            ? 'border-emerald-400/30 bg-emerald-500/15'
                            : 'border-slate-800 bg-slate-950/70'
                        }`}
                      >
                        <div className="mb-1 flex items-center justify-between gap-3">
                          <span className="truncate text-xs font-bold text-emerald-300">
                            {msg.userName}
                            {mine ? ' (You)' : ''}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
                            {new Date(msg.createdAt).toLocaleTimeString()}
                          </span>
                        </div>
                        <p className="break-words text-sm text-slate-100">{msg.text}</p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {error && (
              <div
                role="alert"
                className={`mx-5 mb-3 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                  errorKind === 'moderation'
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                    : errorKind === 'ratelimit'
                      ? 'border-yellow-500/40 bg-yellow-500/15 text-yellow-200'
                      : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                }`}
              >
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form
              onSubmit={handleSubmit}
              className="flex flex-col gap-2 border-t border-slate-800/80 bg-black/30 p-4 sm:flex-row sm:items-center"
            >
              <div className="relative flex-1">
                <input
                  type="text"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  maxLength={400}
                  aria-label="Chat message"
                  placeholder="Share your thoughts on the match..."
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-4 py-2.5 pr-16 text-sm text-white placeholder-slate-500 focus-visible:border-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/40"
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[10px] text-slate-500 tabular-nums">
                  {text.length}/400
                </span>
              </div>
              <button
                type="submit"
                disabled={sending || !selectedMatchId || text.trim().length === 0}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                <span>{sending ? 'Sending...' : 'Send'}</span>
              </button>
            </form>
          </>
        )}
      </div>
    </section>
  );
}
