import type {
  CommentaryEventType,
  CommentaryPolicy,
  DeliveryExtraType,
  NormalizedDeliveryEvent,
} from './commentary.types';

const VALID_EXTRA_TYPES = new Set<DeliveryExtraType>(['WIDE', 'NO_BALL', 'BYE', 'LEG_BYE']);

/**
 * Classifies whether a delivery is legal according to standard cricket laws.
 * Wides and no-balls are illegal; byes and leg-byes are legal.
 */
export function isLegalDeliveryExtra(extraType: DeliveryExtraType | null): boolean {
  return extraType !== 'WIDE' && extraType !== 'NO_BALL';
}

/**
 * Validates and normalizes an incoming verified delivery event.
 * Throws if required structural invariants are violated.
 */
export function normalizeDeliveryEvent(
  raw: Omit<NormalizedDeliveryEvent, 'totalRuns' | 'isLegal'> & {
    totalRuns?: number;
    isLegal?: boolean;
  }
): NormalizedDeliveryEvent {
  if (!raw.matchId || !raw.matchId.trim()) {
    throw new Error('Delivery event requires a non-empty matchId');
  }
  if (!Number.isInteger(raw.inningsNumber) || raw.inningsNumber < 1) {
    throw new Error(`Invalid inningsNumber: ${raw.inningsNumber}`);
  }
  if (!Number.isInteger(raw.overNumber) || raw.overNumber < 0) {
    throw new Error(`Invalid overNumber: ${raw.overNumber}`);
  }
  if (!Number.isInteger(raw.ballNumber) || raw.ballNumber < 0) {
    throw new Error(`Invalid ballNumber: ${raw.ballNumber}`);
  }
  if (!Number.isInteger(raw.batsmanRuns) || raw.batsmanRuns < 0) {
    throw new Error(`Invalid batsmanRuns: ${raw.batsmanRuns}`);
  }
  if (!Number.isInteger(raw.extraRuns) || raw.extraRuns < 0) {
    throw new Error(`Invalid extraRuns: ${raw.extraRuns}`);
  }
  if (raw.extraType !== null && !VALID_EXTRA_TYPES.has(raw.extraType)) {
    throw new Error(`Unsupported extraType: ${String(raw.extraType)}`);
  }

  const isLegal = isLegalDeliveryExtra(raw.extraType);
  const totalRuns = raw.batsmanRuns + raw.extraRuns;

  return {
    ...raw,
    matchId: raw.matchId.trim(),
    battingTeam: raw.battingTeam.trim() || 'Batting Team',
    bowlingTeam: raw.bowlingTeam.trim() || 'Bowling Team',
    batter: raw.batter?.trim() || null,
    bowler: raw.bowler?.trim() || null,
    wicketType: raw.isWicket ? raw.wicketType?.trim() || null : null,
    providerDeliveryId: raw.providerDeliveryId?.trim() || null,
    isLegal,
    totalRuns,
    sourceProvider: raw.sourceProvider.trim() || 'unknown',
  };
}

/**
 * Produces a stable, collision-free deduplication key for a verified delivery event.
 * Prefers the provider's unique delivery ID when available; otherwise uses a validated composite key.
 */
export function buildCommentaryEventKey(event: NormalizedDeliveryEvent): string {
  const provider = event.sourceProvider.toLowerCase();
  if (event.providerDeliveryId) {
    return `${provider}:${event.matchId}:delivery:${event.providerDeliveryId}`;
  }
  if (typeof event.seq === 'number' && Number.isInteger(event.seq) && event.seq > 0) {
    return `${provider}:${event.matchId}:seq:${event.seq}`;
  }
  const extraTag = event.extraType ?? 'LEGAL';
  const wicketTag = event.isWicket ? 'W' : 'NW';
  return `${provider}:${event.matchId}:inn${event.inningsNumber}:ov${event.overNumber}.b${event.ballNumber}:${extraTag}:${event.totalRuns}:${wicketTag}`;
}

/**
 * Classifies a verified delivery into a commentary event type.
 */
export function classifyCommentaryEvent(event: NormalizedDeliveryEvent): CommentaryEventType {
  if (event.isWicket) return 'WICKET';
  if (event.extraType === null && event.batsmanRuns === 6) return 'SIX';
  if (event.extraType === null && event.batsmanRuns === 4) return 'FOUR';
  if (event.isEndOfOver) return 'END_OF_OVER';
  if (event.extraType === 'WIDE') return 'WIDE';
  if (event.extraType === 'NO_BALL') return 'NO_BALL';
  if (event.extraType === 'BYE') return 'BYE';
  if (event.extraType === 'LEG_BYE') return 'LEG_BYE';
  if (event.totalRuns === 0) return 'DOT';
  return 'RUNS';
}

/**
 * Determines whether a verified event should trigger Gemini commentary under the active policy.
 * - `highlights`: wickets, fours, sixes, and end-of-over deliveries only.
 * - `all`: every verified delivery.
 */
export function isEventEligibleForCommentary(
  event: NormalizedDeliveryEvent,
  policy: CommentaryPolicy
): boolean {
  if (policy === 'all') return true;
  if (event.isWicket) return true;
  if (event.extraType === null && (event.batsmanRuns === 4 || event.batsmanRuns === 6)) {
    return true;
  }
  return event.isEndOfOver;
}
