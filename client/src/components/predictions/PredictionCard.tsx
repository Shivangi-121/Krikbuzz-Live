import { CheckCircle2, Lock, Target } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { extractApiError } from '../../services/api';
import {
  submitPrediction,
  type PredictionBucket,
  type PredictionDTO,
} from '../../services/communityService';
import { useAuthStore } from '../../store/useAuthStore';
import type { MatchSummary } from '../../types/match';
import { Badge } from '../ui/Badge';

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5 runs', hint: 'Tight over' },
  { value: '6-10', label: '6–10 runs', hint: 'Balanced over' },
  { value: '11+', label: '11+ runs', hint: 'Big over' },
];

interface PredictionCardProps {
  match: MatchSummary | null;
  onPredicted?: (prediction: PredictionDTO) => void;
}

export function PredictionCard({ match, onPredicted }: PredictionCardProps) {
  const { user, openAuthModal } = useAuthStore();
  const currentOver = match ? Math.floor(match.legalBalls / 6) : 0;
  const defaultNextOver = match
    ? match.status === 'UPCOMING' && match.legalBalls === 0
      ? 0
      : currentOver + 1
    : 0;

  const [inningsNumber, setInningsNumber] = useState(match?.currentInnings ?? 1);
  const [overNumber, setOverNumber] = useState(defaultNextOver);
  const [bucket, setBucket] = useState<PredictionBucket>('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<PredictionDTO | null>(null);

  useEffect(() => {
    setInningsNumber(match?.currentInnings ?? 1);
    setOverNumber(defaultNextOver);
    setError(null);
    setSubmitted(null);
  }, [match?.id, match?.currentInnings, defaultNextOver]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!match || !user || submitting) return;

    setSubmitting(true);
    setError(null);
    try {
      const prediction = await submitPrediction(match.id, {
        inningsNumber,
        overNumber,
        bucket,
      });
      setSubmitted(prediction);
      onPredicted?.(prediction);
    } catch (err) {
      const { message } = extractApiError(err, 'Could not submit prediction.');
      setError(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="stadium-glass rounded-2xl border border-emerald-400/20 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
        <div className="flex items-center gap-2">
          <Target className="h-5 w-5 text-emerald-400" />
          <div>
            <h2 className="text-base font-bold text-white">Predict the Next Over</h2>
            <p className="text-xs text-slate-400">
              Exact bucket: 10 pts · Adjacent bucket: 3 pts · Locks when the over begins
            </p>
          </div>
        </div>
        {match && (
          <Badge variant={match.status === 'LIVE' ? 'green' : 'slate'}>
            Inn {match.currentInnings} · Over {match.overs}
          </Badge>
        )}
      </div>

      {!user ? (
        <div className="mt-4 flex flex-col items-start justify-between gap-3 rounded-xl border border-emerald-400/20 bg-slate-950/60 p-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2.5 text-sm text-slate-200">
            <Lock className="h-4 w-4 text-emerald-400" />
            <span>Sign in to submit your over prediction and climb the leaderboard.</span>
          </div>
          <button
            type="button"
            onClick={() => openAuthModal('login')}
            className="shrink-0 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
          >
            Sign In
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="pred-innings"
                className="mb-1 block text-xs font-medium text-slate-300"
              >
                Innings
              </label>
              <input
                id="pred-innings"
                type="number"
                min={1}
                max={4}
                value={inningsNumber}
                onChange={(e) => setInningsNumber(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="pred-over" className="mb-1 block text-xs font-medium text-slate-300">
                Over Number (0-indexed)
              </label>
              <input
                id="pred-over"
                type="number"
                min={0}
                max={50}
                value={overNumber}
                onChange={(e) => setOverNumber(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
              />
            </div>
          </div>

          <fieldset>
            <legend className="mb-2 text-xs font-medium text-slate-300">
              Runs scored in over {overNumber}
            </legend>
            <div className="grid grid-cols-3 gap-2">
              {BUCKETS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setBucket(option.value)}
                  aria-pressed={bucket === option.value}
                  className={`rounded-xl border px-3 py-2.5 text-center transition ${
                    bucket === option.value
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100'
                      : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-emerald-500/40'
                  }`}
                >
                  <div className="text-sm font-bold">{option.label}</div>
                  <div className="text-[11px] text-slate-400">{option.hint}</div>
                </button>
              ))}
            </div>
          </fieldset>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/35 bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-200"
            >
              {error}
            </div>
          )}

          {submitted && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3.5 py-2.5 text-xs text-emerald-100">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>
                Locked in! Predicted <strong>{submitted.bucket}</strong> runs for innings{' '}
                {submitted.inningsNumber}, over {submitted.overNumber}.
                {submitted.settledAt ? ` Settled: ${submitted.points} pts.` : ' Pending settlement.'}
              </span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !match || match.status === 'COMPLETED'}
            className="w-full rounded-xl bg-emerald-500 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting
              ? 'Submitting...'
              : match?.status === 'COMPLETED'
                ? 'Match Completed'
                : 'Lock Prediction'}
          </button>
        </form>
      )}
    </div>
  );
}
