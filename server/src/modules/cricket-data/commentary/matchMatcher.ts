export interface MatchCandidate {
  provider: string;
  externalId: string;
  teamA: string;
  teamB: string;
  tournament: string | null;
  format: string | null;
  venue: string | null;
  startedAt: string | null;
}

export interface MatchConfidenceResult {
  matched: boolean;
  confidence: number;
  reasons: string[];
}

export const MATCH_CONFIDENCE_THRESHOLD = 0.75;

function normalizeText(input: string | null | undefined): string {
  if (!input) return '';
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenOverlapScore(a: string | null | undefined, b: string | null | undefined): number {
  const normA = normalizeText(a);
  const normB = normalizeText(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const setA = new Set(normA.split(' '));
  const setB = new Set(normB.split(' '));
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : intersection / union;
}

function teamsMatchScore(a: MatchCandidate, b: MatchCandidate): boolean {
  const a1 = normalizeText(a.teamA);
  const a2 = normalizeText(a.teamB);
  const b1 = normalizeText(b.teamA);
  const b2 = normalizeText(b.teamB);
  if (!a1 || !a2 || !b1 || !b2) return false;

  const directMatch =
    (a1 === b1 && a2 === b2) ||
    (a1 === b2 && a2 === b1);
  if (directMatch) return true;

  const sameOrder = tokenOverlapScore(a1, b1) >= 0.7 && tokenOverlapScore(a2, b2) >= 0.7;
  const swappedOrder = tokenOverlapScore(a1, b2) >= 0.7 && tokenOverlapScore(a2, b1) >= 0.7;
  return sameOrder || swappedOrder;
}

function datesWithinOneDay(dateA: string | null, dateB: string | null): boolean {
  if (!dateA || !dateB) return false;
  const tsA = Date.parse(dateA);
  const tsB = Date.parse(dateB);
  if (!Number.isFinite(tsA) || !Number.isFinite(tsB)) return false;
  const oneDayMs = 24 * 60 * 60 * 1000;
  return Math.abs(tsA - tsB) <= oneDayMs;
}

/**
 * Confidence-based cross-provider match identifier.
 *
 * Weights (max = 1.00):
 * - Teams match (order-insensitive): 0.45
 * - Start date within +/- 24 hours:  0.25
 * - Match format matches:            0.15
 * - Tournament/competition overlap:  0.10
 * - Venue overlap:                   0.05
 *
 * IMPORTANT: Matching on team names alone yields 0.45 (< 0.75 threshold) and is REJECTED,
 * preventing commentary from ever being attached to the wrong meeting between two teams.
 */
export function evaluateCrossProviderMatch(
  primary: MatchCandidate,
  secondary: MatchCandidate
): MatchConfidenceResult {
  let score = 0;
  const reasons: string[] = [];

  if (teamsMatchScore(primary, secondary)) {
    score += 0.45;
    reasons.push('teams_match');
  } else {
    return { matched: false, confidence: 0, reasons: ['teams_mismatch'] };
  }

  if (datesWithinOneDay(primary.startedAt, secondary.startedAt)) {
    score += 0.25;
    reasons.push('date_within_1_day');
  }

  const formatA = normalizeText(primary.format);
  const formatB = normalizeText(secondary.format);
  if (formatA && formatB && (formatA === formatB || formatA.includes(formatB) || formatB.includes(formatA))) {
    score += 0.15;
    reasons.push('format_match');
  }

  if (tokenOverlapScore(primary.tournament, secondary.tournament) >= 0.4) {
    score += 0.1;
    reasons.push('tournament_match');
  }

  if (tokenOverlapScore(primary.venue, secondary.venue) >= 0.4) {
    score += 0.05;
    reasons.push('venue_match');
  }

  const confidence = Number(score.toFixed(2));
  return {
    matched: confidence >= MATCH_CONFIDENCE_THRESHOLD,
    confidence,
    reasons,
  };
}
