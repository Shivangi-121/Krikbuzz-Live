import { Bot, RotateCcw, Send, ShieldCheck, Sparkles } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Badge } from '../components/ui/Badge';
import { MatchSelector } from '../components/ui/MatchSelector';
import { extractApiError } from '../services/api';
import { askTheMatch, type AskMatchResponse } from '../services/communityService';
import { fetchMatches } from '../services/matchService';
import type { MatchSummary } from '../types/match';

const EXAMPLE_QUESTIONS = [
  'Who is currently dominating the match?',
  'Who has scored the most runs so far?',
  'Which bowler has taken the most wickets?',
  'Summarize the current match situation and run rate.',
];

export function AskTheMatchPage() {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState('');
  const [matchesLoading, setMatchesLoading] = useState(true);

  const [question, setQuestion] = useState('');
  const [lastQuestion, setLastQuestion] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [response, setResponse] = useState<AskMatchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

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
      setError(message);
    } finally {
      setMatchesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  // Reset response/error and invalidate any in-flight request when switching matches.
  useEffect(() => {
    requestIdRef.current += 1;
    setResponse(null);
    setError(null);
    setSubmitting(false);
  }, [selectedMatchId]);

  const runQuestion = async (text: string) => {
    const trimmed = text.trim();
    if (!selectedMatchId || trimmed.length < 3 || submitting) return;

    const reqId = requestIdRef.current + 1;
    requestIdRef.current = reqId;
    setLastQuestion(trimmed);
    setSubmitting(true);
    setError(null);
    try {
      const answer = await askTheMatch(selectedMatchId, trimmed);
      if (requestIdRef.current !== reqId) return;
      if (!answer?.answer?.trim()) {
        setError('AI returned an empty answer. Please try again.');
        setResponse(null);
        return;
      }
      setResponse(answer);
    } catch (err) {
      if (requestIdRef.current !== reqId) return;
      const { status, message } = extractApiError(
        err,
        'Unable to reach Ask the Match right now.'
      );
      if (status === 429) {
        setError(`Rate limit or quota reached: ${message}`);
      } else if (status === 504) {
        setError(`Request timed out: ${message}`);
      } else if (status === 503) {
        setError(`AI service temporarily unavailable: ${message}`);
      } else {
        setError(message);
      }
    } finally {
      if (requestIdRef.current === reqId) {
        setSubmitting(false);
      }
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runQuestion(question);
  };

  return (
    <section className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2">
            <Badge variant="green">
              <Sparkles className="h-3 w-3" />
              Grounded AI
            </Badge>
            <Badge variant="slate">
              <ShieldCheck className="h-3 w-3" />
              verified_match_data
            </Badge>
          </div>
          <h1 className="text-3xl font-black tracking-tight text-white sm:text-4xl">
            Ask the Match
          </h1>
          <p className="mt-1 text-sm text-slate-300">
            AI answers grounded strictly in backend-verified match stats — never fabricated scores.
          </p>
        </div>

        <MatchSelector
          matches={matches}
          selectedId={selectedMatchId}
          onChange={setSelectedMatchId}
          loading={matchesLoading}
        />
      </div>

      <div className="stadium-glass rounded-2xl border border-emerald-400/20 p-6">
        <div className="mb-4 flex flex-wrap gap-2">
          {EXAMPLE_QUESTIONS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={submitting || !selectedMatchId}
              onClick={() => {
                setQuestion(prompt);
                void runQuestion(prompt);
              }}
              className="rounded-full border border-emerald-400/25 bg-slate-950/70 px-3.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-400/60 hover:text-emerald-200 disabled:opacity-50"
            >
              {prompt}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            minLength={3}
            maxLength={300}
            aria-label="Ask a question about the match"
            placeholder="Ask about score, top scorer, wickets, or match situation..."
            className="flex-1 rounded-xl border border-slate-700 bg-slate-950/80 px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={submitting || !selectedMatchId || question.trim().length < 3}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            <span>{submitting ? 'Analyzing...' : 'Ask'}</span>
          </button>
        </form>

        {submitting && (
          <div
            role="status"
            aria-live="polite"
            className="mt-5 flex items-center gap-2.5 rounded-xl border border-emerald-400/20 bg-slate-950/60 px-4 py-3 text-xs text-emerald-200"
          >
            <Bot className="h-4 w-4 motion-safe:animate-pulse" />
            <span>Analyzing verified match data…</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/35 bg-rose-500/15 p-4 text-sm text-rose-200"
          >
            <span className="min-w-0 flex-1">{error}</span>
            {lastQuestion && selectedMatchId && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void runQuestion(lastQuestion)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-rose-300/40 bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-100 transition hover:bg-rose-500/30 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Retry
              </button>
            )}
          </div>
        )}

        {response ? (
          <div className="mt-5 space-y-3 rounded-xl border border-emerald-400/30 bg-slate-950/75 p-5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={response.aiUsed ? 'green' : 'yellow'}>
                <Bot className="h-3 w-3" />
                {response.aiUsed
                  ? response.provider === 'gemini' || response.fallbackUsed
                    ? 'Answered by Gemini'
                    : 'Answered by Groq'
                  : 'Verified Stats Only'}
              </Badge>
              {response.cacheHit && <Badge variant="slate">Cached answer</Badge>}
              <Badge variant="slate">source: {response.source}</Badge>
            </div>
            <p className="text-sm leading-relaxed text-slate-100">{response.answer}</p>
          </div>
        ) : (
          !submitting &&
          !error && (
            <div className="mt-6 rounded-xl border border-slate-800/80 bg-black/25 p-6 text-center">
              <Bot className="mx-auto mb-2 h-8 w-8 text-emerald-400/60" />
              <p className="text-sm font-medium text-slate-200">
                Select a match and ask a cricket question above
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Answers separate verified backend statistics from AI wording.
              </p>
            </div>
          )
        )}
      </div>
    </section>
  );
}
