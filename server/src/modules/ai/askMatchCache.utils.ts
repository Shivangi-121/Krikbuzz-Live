import { createHash } from 'crypto';
import type { VerifiedMatchFacts } from './ai.types';

export type AskQuestionCategory = 'live_state' | 'stable';

export const SIMILARITY_THRESHOLD = 0.8;

const LIVE_STATE_PATTERN =
  /\b(score|scores|scoring|run\s*rate|rrr|crr|required|target|chase|chasing|defend|defending|over|overs|wicket|wickets|batter|batters|batsman|batsmen|bowler|bowlers|batting|bowling|dominat|winning|leading|ahead|behind|situation|status|current|currently|right\s+now|at\s+the\s+moment|so\s+far|top\s+scorer|most\s+runs?|most\s+wickets?|highest|strike\s*rate|economy|latest|update)\b/i;

const FILLER_PHRASES: ReadonlyArray<RegExp> = [
  /^(?:hey|hi|hello|please|kindly|yo)\s+/i,
  /^(?:can|could|would|will)\s+you\s+(?:please\s+)?(?:tell\s+me|give\s+me|show\s+me|explain|share)\s+/i,
  /^(?:tell\s+me|give\s+me|show\s+me|let\s+me\s+know|what\s+is)\s+/i,
  /\s+(?:please|right\s+now|at\s+the\s+moment|currently|so\s+far|for\s+this\s+match|in\s+this\s+match)$/gi,
  /\b(?:right\s+now|at\s+the\s+moment|currently|so\s+far)\b/gi,
];

const SYNONYM_REPLACEMENTS: ReadonlyArray<[RegExp, string]> = [
  [/\bwhat'?s\b/g, 'what is'],
  [/\bwho'?s\b/g, 'who is'],
  [/\bhow'?s\b/g, 'how is'],
  [/\brrr\b/g, 'required run rate'],
  [/\bcrr\b/g, 'run rate'],
  [/\bbatsmen\b/g, 'batter'],
  [/\bbatsman\b/g, 'batter'],
  [/\bbatters\b/g, 'batter'],
  [/\bscorecard\b/g, 'score'],
  [/\bscores\b/g, 'score'],
  [/\bwickets\b/g, 'wicket'],
  [/\bovers\b/g, 'over'],
  [/\bruns\b/g, 'run'],
  [/\bmatch\s+score\b/g, 'score'],
  [/\bcurrent\s+score\b/g, 'score'],
  [/\btop\s+scorer\b/g, 'most run'],
  [/\bhighest\s+scorer\b/g, 'most run'],
  [/\bleading\s+run\s+scorer\b/g, 'most run'],
  [/\bmost\s+run\s+scorer\b/g, 'most run'],
  [/\bleading\s+wicket\s+taker\b/g, 'most wicket'],
  [/\btop\s+bowler\b/g, 'most wicket'],
  [/\bchasing\b/g, 'target'],
];

const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'is',
  'are',
  'was',
  'were',
  'of',
  'in',
  'on',
  'at',
  'to',
  'for',
  'with',
  'by',
  'me',
  'you',
  'please',
  'what',
  'how',
  'tell',
  'give',
  'show',
  'this',
  'that',
  'match',
  'game',
  'today',
  'now',
  'team',
]);

/**
 * Classifies a question into `live_state` (invalidated when live score/state changes)
 * or `stable` (survives unrelated live score updates with a longer TTL).
 */
export function classifyQuestionCategory(question: string): AskQuestionCategory {
  return LIVE_STATE_PATTERN.test(question) ? 'live_state' : 'stable';
}

/**
 * Deterministically normalizes a question without any external AI or embedding API calls.
 */
export function normalizeQuestion(raw: string): string {
  let text = raw
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');

  // Expand contractions & synonyms BEFORE stripping punctuation so "what's" -> "what is".
  for (const [pattern, replacement] of SYNONYM_REPLACEMENTS) {
    text = text.replace(pattern, replacement);
  }

  text = text
    .replace(/[?!.,;:"'`()[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ');

  // Strip harmless leading/trailing conversational filler in a couple of safe passes.
  for (let i = 0; i < 2; i++) {
    for (const filler of FILLER_PHRASES) {
      text = text.replace(filler, ' ');
    }
    text = text.replace(/\s+/g, ' ').trim();
  }

  return text;
}

export function hashShort(input: string, length = 16): string {
  return createHash('sha256').update(input, 'utf8').digest('hex').slice(0, length);
}

/**
 * Builds a deterministic context fingerprint.
 * - `live_state`: changes whenever score, wickets, overs, run rate, target, RRR,
 *   current innings, status, top batter, or top bowler changes.
 * - `stable`: depends only on match identity & static metadata (format/tournament/venue),
 *   so live score ticks do NOT unnecessarily invalidate stable answers.
 */
export function buildContextFingerprint(
  facts: VerifiedMatchFacts,
  category: AskQuestionCategory
): string {
  const payload =
    category === 'live_state'
      ? {
          category,
          matchId: facts.matchId,
          status: facts.status,
          statusText: facts.statusText,
          currentInnings: facts.currentInnings,
          inningsSummary: facts.inningsSummary,
          topBatter: facts.topBatter,
          topBowler: facts.topBowler,
          target: facts.target,
          requiredRunRate: facts.requiredRunRate,
        }
      : {
          category,
          matchId: facts.matchId,
          format: facts.format,
          tournament: facts.tournament,
          venue: facts.venue,
        };

  return hashShort(JSON.stringify(payload), 16);
}

export function buildAskCacheKey(
  matchId: string,
  contextFingerprint: string,
  questionHash: string
): string {
  return `ask-match:v1:${matchId}:${contextFingerprint}:${questionHash}`;
}

export function buildAskIndexKey(matchId: string, contextFingerprint: string): string {
  return `ask-match:v1:index:${matchId}:${contextFingerprint}`;
}

export function buildAskLockKey(cacheKey: string): string {
  return `${cacheKey}:lock`;
}

function extractSignificantTokens(normalized: string): Set<string> {
  const tokens = normalized
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !STOP_WORDS.has(t));
  return new Set(tokens);
}

function hasSemanticConflict(a: string, b: string): boolean {
  // Never confuse target vs current score
  const aTarget = /\b(target|required)\b/.test(a);
  const bTarget = /\b(target|required)\b/.test(b);
  if (aTarget !== bTarget) return true;

  // Never confuse batter vs bowler
  const aBatter = /\bbatter\b/.test(a);
  const bBatter = /\bbatter\b/.test(b);
  const aBowler = /\bbowler\b/.test(a);
  const bBowler = /\bbowler\b/.test(b);
  if (aBatter !== bBatter || aBowler !== bBowler) return true;

  // Never confuse most runs vs most wickets
  const aMostRun = /\bmost run\b/.test(a);
  const bMostRun = /\bmost run\b/.test(b);
  const aMostWicket = /\bmost wicket\b/.test(a);
  const bMostWicket = /\bmost wicket\b/.test(b);
  if (aMostRun !== bMostRun || aMostWicket !== bMostWicket) return true;

  // Never confuse explicit numbers (e.g. innings 1 vs innings 2, over 5 vs over 6)
  const aNums = [...a.matchAll(/\b\d+\b/g)].map((m) => m[0]).sort().join(',');
  const bNums = [...b.matchAll(/\b\d+\b/g)].map((m) => m[0]).sort().join(',');
  if (aNums !== bNums) return true;

  // Never confuse win/dominating vs rules/venue/format
  const aDominate = /\b(dominat|winning|leading|ahead)\b/.test(a);
  const bDominate = /\b(dominat|winning|leading|ahead)\b/.test(b);
  if (aDominate !== bDominate) return true;

  return false;
}

/**
 * Computes conservative token Jaccard similarity between two normalized questions.
 * Returns 0 if any semantic conflict guard triggers.
 */
export function computeQuestionSimilarity(normalizedA: string, normalizedB: string): number {
  if (!normalizedA || !normalizedB) return 0;
  if (normalizedA === normalizedB) return 1;
  if (hasSemanticConflict(normalizedA, normalizedB)) return 0;

  const setA = extractSignificantTokens(normalizedA);
  const setB = extractSignificantTokens(normalizedB);
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export interface SimilarCandidateMatch {
  questionHash: string;
  normalizedQuestion: string;
  similarity: number;
}

/**
 * Finds the best cached question strictly above `threshold` (default 0.80)
 * within the same match and context fingerprint.
 */
export function findBestSimilarCandidate(
  targetNormalized: string,
  candidates: Array<{ questionHash: string; normalizedQuestion: string }>,
  threshold = SIMILARITY_THRESHOLD
): SimilarCandidateMatch | null {
  let best: SimilarCandidateMatch | null = null;

  for (const candidate of candidates) {
    const similarity = computeQuestionSimilarity(targetNormalized, candidate.normalizedQuestion);
    if (similarity >= threshold && (!best || similarity > best.similarity)) {
      best = {
        questionHash: candidate.questionHash,
        normalizedQuestion: candidate.normalizedQuestion,
        similarity,
      };
    }
  }

  return best;
}
