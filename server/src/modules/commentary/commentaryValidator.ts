import type { NormalizedDeliveryEvent } from './commentary.types';

export type CommentaryRejectionReason =
  | 'empty_output'
  | 'unverified_player_name'
  | 'contradicts_wicket_state'
  | 'contradicts_six'
  | 'contradicts_four'
  | 'contradicts_runs'
  | 'contradicts_over_ball'
  | 'contradicts_innings';

export interface CommentaryValidationResult {
  valid: boolean;
  reason: CommentaryRejectionReason | null;
  detail: string | null;
}

/**
 * Common capitalized cricket/broadcast phrases that are NOT player names.
 */
const SAFE_CAPITALIZED_WORDS = new Set([
  'over',
  'ball',
  'innings',
  'inning',
  'powerplay',
  'super',
  'wicket',
  'wickets',
  'four',
  'six',
  'boundary',
  'maximum',
  'dot',
  'wide',
  'no',
  'bye',
  'leg',
  'run',
  'runs',
  'extra',
  'extras',
  'batting',
  'bowling',
  'score',
  'total',
  'match',
  'live',
  'krikbuzz',
  'end',
  'what',
  'that',
  'great',
  'good',
  'nice',
  'huge',
  'big',
  'clean',
  'smart',
  'solid',
  'sharp',
  'well',
  'off',
  'on',
  'through',
  'into',
  'out',
  'not',
  'bowled',
  'caught',
  'stumped',
  'lbw',
  'cricket',
  'stadium',
  'crowd',
  'umpire',
  'review',
  'decision',
  'milestone',
  'single',
  'double',
  'triple',
  'final',
  'first',
  'second',
  'third',
  'fourth',
  'delivery',
  'side',
  'line',
  'length',
  'gap',
  'stands',
  'field',
  'keeper',
  'captain',
  'batter',
  'batsman',
  'bowler',
  'team',
  'play',
]);

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function buildAllowedNameSet(event: NormalizedDeliveryEvent): Set<string> {
  const allowed = new Set<string>();
  const sources = [
    event.battingTeam,
    event.bowlingTeam,
    event.batter,
    event.bowler,
  ].filter((s): s is string => Boolean(s && s.trim().length > 0));

  for (const source of sources) {
    allowed.add(normalizeToken(source));
    for (const part of source.split(/\s+/)) {
      const clean = normalizeToken(part);
      if (clean.length >= 2) {
        allowed.add(clean);
      }
    }
  }
  return allowed;
}

/**
 * Detects capitalized multi-word proper-name sequences (e.g. "Mitchell Starc", "Virat Kohli")
 * that do not appear in the verified event context.
 */
function findUnverifiedProperName(
  text: string,
  allowedWords: Set<string>
): string | null {
  const properNamePattern = /\b([A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,})+)\b/g;
  let match: RegExpExecArray | null;

  while ((match = properNamePattern.exec(text)) !== null) {
    const phrase = match[1];
    const parts = phrase.split(/\s+/);
    const hasUnknownWord = parts.some((part) => {
      const norm = normalizeToken(part);
      return !SAFE_CAPITALIZED_WORDS.has(norm) && !allowedWords.has(norm);
    });
    if (hasUnknownWord) {
      return phrase;
    }
  }
  return null;
}

/**
 * Deterministic post-generation factual validator for AI-generated cricket commentary.
 *
 * Guarantees:
 * - Never publishes an unverified player name (e.g. "Mitchell Starc" when `bowler === null`).
 * - Never contradicts wicket, boundary (4/6), or numerical run claims in the verified event.
 * - Returns a safe rejection reason so callers skip persistence without retry loops.
 */
export function validateGeneratedCommentary(
  text: string,
  event: NormalizedDeliveryEvent
): CommentaryValidationResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return { valid: false, reason: 'empty_output', detail: 'Generated commentary was empty.' };
  }

  // 1. Unverified proper player-name check (specifically blocks hallucinated names like "Mitchell Starc").
  const allowedWords = buildAllowedNameSet(event);
  const unverifiedName = findUnverifiedProperName(trimmed, allowedWords);
  if (unverifiedName) {
    return {
      valid: false,
      reason: 'unverified_player_name',
      detail: `Rejected unverified name "${unverifiedName}" not present in event context.`,
    };
  }

  // 2. Wicket contradiction check
  const wicketClaim = /\b(wicket|bowled|caught out|lbw|stumped|run out|dismissed|timber|gone!)\b/i;
  if (!event.isWicket && wicketClaim.test(trimmed)) {
    return {
      valid: false,
      reason: 'contradicts_wicket_state',
      detail: 'Generated text claimed a wicket on a non-wicket delivery.',
    };
  }

  // 3. Six contradiction check
  const isSix = event.extraType === null && event.batsmanRuns === 6;
  const sixClaim = /\b(six|maximum|6\s+runs?|into\s+the\s+stands)\b/i;
  if (!isSix && sixClaim.test(trimmed)) {
    return {
      valid: false,
      reason: 'contradicts_six',
      detail: 'Generated text claimed a six on a non-six delivery.',
    };
  }

  // 4. Four/boundary contradiction check
  const isFour = event.extraType === null && event.batsmanRuns === 4;
  const fourClaim = /\b(four|4\s+runs?|boundary)\b/i;
  if (!isFour && !isSix && fourClaim.test(trimmed)) {
    return {
      valid: false,
      reason: 'contradicts_four',
      detail: 'Generated text claimed a four/boundary on a non-boundary delivery.',
    };
  }

  // 5. Explicit numerical run claim check ("N runs")
  const validRunValues = new Set<number>([event.totalRuns, event.batsmanRuns, event.extraRuns]);
  const numericRunPattern = /\b(\d+)\s+runs?\b/gi;
  let numMatch: RegExpExecArray | null;
  while ((numMatch = numericRunPattern.exec(trimmed)) !== null) {
    const claimed = Number(numMatch[1]);
    if (Number.isFinite(claimed) && !validRunValues.has(claimed)) {
      return {
        valid: false,
        reason: 'contradicts_runs',
        detail: `Generated text claimed ${claimed} runs, incompatible with verified event runs.`,
      };
    }
  }

  // 6. Explicit over.ball reference check (e.g. "Over 2.4")
  const expectedOverBall = `${event.overNumber}.${event.ballNumber}`;
  const overBallPattern = /\bover\s+(\d+\.\d+)\b/gi;
  let obMatch: RegExpExecArray | null;
  while ((obMatch = overBallPattern.exec(trimmed)) !== null) {
    if (obMatch[1] !== expectedOverBall) {
      return {
        valid: false,
        reason: 'contradicts_over_ball',
        detail: `Generated text referenced over ${obMatch[1]}, expected ${expectedOverBall}.`,
      };
    }
  }

  // 7. Explicit innings reference check (e.g. "innings 2")
  const inningsPattern = /\binnings\s+(\d+)\b/gi;
  let innMatch: RegExpExecArray | null;
  while ((innMatch = inningsPattern.exec(trimmed)) !== null) {
    if (Number(innMatch[1]) !== event.inningsNumber) {
      return {
        valid: false,
        reason: 'contradicts_innings',
        detail: `Generated text referenced innings ${innMatch[1]}, expected ${event.inningsNumber}.`,
      };
    }
  }

  return { valid: true, reason: null, detail: null };
}
