import { Bot, RotateCcw, Send, ShieldCheck } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { apiClient, extractApiError } from '../../services/api';
import { Badge } from '../ui/Badge';

interface AskTheMatchPanelProps {
  matchId: string;
  matchTitle: string;
}

interface AskResponse {
  answer: string;
  source: string;
  aiUsed: boolean;
  model: string | null;
  provider?: 'groq' | 'gemini' | null;
  fallbackUsed?: boolean;
  cacheHit?: boolean;
}

const SUGGESTED_QUESTIONS = [
  'Who is currently dominating?',
  'Who has scored the most runs?',
  'Which bowler has taken the most wickets?',
  'Explain the current match situation.',
];

export function AskTheMatchPanel({ matchId, matchTitle }: AskTheMatchPanelProps) {
  const [question, setQuestion] = useState('');
  const [lastQuestion, setLastQuestion] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [response, setResponse] = useState<AskResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    requestIdRef.current += 1;
    setResponse(null);
    setError(null);
    setSubmitting(false);
  }, [matchId]);

  const submitQuestion = async (text: string) => {
    const trimmed = text.trim();
    if (trimmed.length < 3 || submitting) return;

    const reqId = requestIdRef.current + 1;
    requestIdRef.current = reqId;
    setLastQuestion(trimmed);
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiClient.post<AskResponse>(
        `/api/cricket/matches/${encodeURIComponent(matchId)}/ask`,
        { question: trimmed },
        { timeout: 20_000 }
      );
      if (requestIdRef.current !== reqId) return;
      if (!res.data?.answer?.trim()) {
        setError('AI returned an empty answer. Please try again.');
        setResponse(null);
        return;
      }
      setResponse(res.data);
    } catch (err) {
      if (requestIdRef.current !== reqId) return;
      const { status, message } = extractApiError(
        err,
        'Unable to get an answer right now. Please try again.'
      );
      if (status === 429) {
        setError(`Rate limit or quota reached: ${message}`);
      } else if (status === 504) {
        setError(`Request timed out: ${message}`);
      } else {
        setError(message);
      }
    } finally {
      if (requestIdRef.current === reqId) {
        setSubmitting(false);
      }
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submitQuestion(question);
  };

  return (
    <div className="stadium-glass rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-emerald-400" />
          <div>
            <h2 className="text-base font-bold text-white">Ask the Match</h2>
            <p className="text-[11px] text-slate-400">
              Grounded strictly in verified match data for {matchTitle}
            </p>
          </div>
        </div>
        <Badge variant="green">
          <ShieldCheck className="h-3 w-3" />
          verified_match_data
        </Badge>
      </div>

      {/* Quick Prompts */}
      <div className="mt-4 flex flex-wrap gap-2">
        {SUGGESTED_QUESTIONS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={submitting}
            onClick={() => {
              setQuestion(prompt);
              void submitQuestion(prompt);
            }}
            className="rounded-full border border-slate-700/80 bg-slate-900/70 px-3 py-1 text-xs font-medium text-slate-300 transition hover:border-emerald-500/50 hover:text-emerald-300 disabled:opacity-50"
          >
            {prompt}
          </button>
        ))}
      </div>

      {/* Question Form */}
      <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2 sm:flex-row">
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about scores, top scorers, wickets, or match situation..."
          aria-label="Ask a question about this match"
          minLength={3}
          maxLength={300}
          className="flex-1 rounded-xl border border-slate-700 bg-slate-950/70 px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={submitting || question.trim().length < 3}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
          <span>{submitting ? 'Thinking...' : 'Ask'}</span>
        </button>
      </form>

      {error && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200"
        >
          <span className="min-w-0 flex-1">{error}</span>
          {lastQuestion && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void submitQuestion(lastQuestion)}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-300/40 bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/30 disabled:opacity-50"
            >
              <RotateCcw className="h-3 w-3" />
              Retry
            </button>
          )}
        </div>
      )}

      {response && (
        <div className="mt-4 space-y-2 rounded-xl border border-emerald-500/25 bg-slate-900/70 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={response.aiUsed ? 'green' : 'yellow'}>
              {response.aiUsed
                ? response.provider === 'gemini' || response.fallbackUsed
                  ? 'Answered by Gemini'
                  : 'Answered by Groq'
                : 'Verified Facts'}
            </Badge>
            {response.cacheHit && <Badge variant="slate">Cached answer</Badge>}
            <Badge variant="slate">source: {response.source}</Badge>
          </div>
          <p className="text-sm leading-relaxed text-slate-100">{response.answer}</p>
        </div>
      )}
    </div>
  );
}
