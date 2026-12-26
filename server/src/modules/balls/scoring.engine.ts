import type { ExtraType, WicketType } from '@prisma/client';

export const BALLS_PER_OVER = 6;
export const MAX_WICKETS = 10;
export const DEFAULT_MAX_LEGAL_BALLS = 120; // 20-over innings

export interface InningsScoreState {
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  isCompleted: boolean;
}

export interface DeliveryOutcome {
  batsmanRuns: number;
  extraRuns: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketType: WicketType | null;
  commentary?: string | null;
}

export interface ScoringConfig {
  maxLegalBalls?: number;
}

export interface ComputedBall {
  overNumber: number;
  ballInOver: number;
  batsmanRuns: number;
  extraRuns: number;
  totalRuns: number;
  extraType: ExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  commentary: string | null;
}

export interface BallScoringResult {
  ball: ComputedBall;
  nextInnings: InningsScoreState;
  isEndOfOver: boolean;
}

const ILLEGAL_EXTRA_TYPES: ReadonlySet<ExtraType> = new Set<ExtraType>(['WIDE', 'NO_BALL']);
const WICKET_TYPES_DISALLOWED_ON_WIDE: ReadonlySet<WicketType> = new Set<WicketType>([
  'BOWLED',
  'CAUGHT',
  'LBW',
]);
const WICKET_TYPES_DISALLOWED_ON_NO_BALL: ReadonlySet<WicketType> = new Set<WicketType>([
  'BOWLED',
  'CAUGHT',
  'LBW',
  'STUMPED',
]);

/**
 * Formats integer legal balls as standard cricket overs notation (e.g. 0 -> "0.0", 7 -> "1.1", 12 -> "2.0").
 * Avoids floating-point arithmetic completely.
 */
export function formatOvers(legalBalls: number): string {
  if (!Number.isInteger(legalBalls) || legalBalls < 0) {
    throw new Error(`legalBalls must be a non-negative integer, received ${legalBalls}`);
  }
  const completedOvers = Math.floor(legalBalls / BALLS_PER_OVER);
  const ballsInCurrentOver = legalBalls % BALLS_PER_OVER;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

/**
 * Wides and no-balls do not count as legal deliveries.
 * Byes, leg-byes, and normal deliveries are legal.
 */
export function isLegalDelivery(extraType: ExtraType | null): boolean {
  if (extraType === null) {
    return true;
  }
  return !ILLEGAL_EXTRA_TYPES.has(extraType);
}

/**
 * Computes the 0-indexed overNumber and 1-indexed ballInOver from the legal ball count
 * BEFORE the current delivery is applied.
 *
 * Examples:
 * - legalBallsBefore = 0, legal     -> over 0, ball 1
 * - legalBallsBefore = 5, legal     -> over 0, ball 6 (completes over 0)
 * - legalBallsBefore = 6, legal     -> over 1, ball 1
 * - legalBallsBefore = 2, WIDE      -> over 0, ball 3 (next legal ball will also be over 0, ball 3)
 */
export function getOverAndBall(legalBallsBefore: number): {
  overNumber: number;
  ballInOver: number;
} {
  return {
    overNumber: Math.floor(legalBallsBefore / BALLS_PER_OVER),
    ballInOver: (legalBallsBefore % BALLS_PER_OVER) + 1,
  };
}

function validateStateAndOutcome(
  state: InningsScoreState,
  outcome: DeliveryOutcome,
  maxLegalBalls: number
): void {
  if (state.isCompleted) {
    throw new Error('Cannot record a ball on a completed innings');
  }
  if (state.wickets < 0 || state.wickets >= MAX_WICKETS) {
    throw new Error(`Innings wickets out of valid range to continue: ${state.wickets}`);
  }
  if (state.legalBalls < 0 || state.legalBalls >= maxLegalBalls) {
    throw new Error(
      `Innings legalBalls (${state.legalBalls}) already reached limit (${maxLegalBalls})`
    );
  }
  if (!Number.isInteger(outcome.batsmanRuns) || outcome.batsmanRuns < 0) {
    throw new Error(`batsmanRuns must be a non-negative integer, received ${outcome.batsmanRuns}`);
  }
  if (!Number.isInteger(outcome.extraRuns) || outcome.extraRuns < 0) {
    throw new Error(`extraRuns must be a non-negative integer, received ${outcome.extraRuns}`);
  }

  if (outcome.extraType === 'WIDE') {
    if (outcome.batsmanRuns !== 0) {
      throw new Error('WIDE delivery cannot have batsmanRuns > 0');
    }
    if (outcome.extraRuns < 1) {
      throw new Error('WIDE delivery must have at least 1 extraRun');
    }
  }

  if (outcome.extraType === 'NO_BALL' && outcome.extraRuns < 1) {
    throw new Error('NO_BALL delivery must have at least 1 extraRun');
  }

  if (outcome.extraType === 'BYE' || outcome.extraType === 'LEG_BYE') {
    if (outcome.batsmanRuns !== 0) {
      throw new Error(`${outcome.extraType} delivery cannot have batsmanRuns > 0`);
    }
    if (outcome.extraRuns < 1) {
      throw new Error(`${outcome.extraType} delivery must have at least 1 extraRun`);
    }
  }

  if (outcome.isWicket && outcome.wicketType === null) {
    throw new Error('wicketType must be provided when isWicket is true');
  }
  if (!outcome.isWicket && outcome.wicketType !== null) {
    throw new Error('wicketType must be null when isWicket is false');
  }

  if (outcome.isWicket && outcome.wicketType !== null) {
    if (outcome.extraType === 'WIDE' && WICKET_TYPES_DISALLOWED_ON_WIDE.has(outcome.wicketType)) {
      throw new Error(`Wicket type ${outcome.wicketType} is not allowed on a WIDE`);
    }
    if (
      outcome.extraType === 'NO_BALL' &&
      WICKET_TYPES_DISALLOWED_ON_NO_BALL.has(outcome.wicketType)
    ) {
      throw new Error(`Wicket type ${outcome.wicketType} is not allowed on a NO_BALL`);
    }
  }
}

/**
 * Pure scoring engine function.
 * Validates the current innings state and delivery outcome, then returns the
 * computed ball record and the next innings totals without mutating inputs.
 */
export function applyDeliveryToInnings(
  state: InningsScoreState,
  outcome: DeliveryOutcome,
  config: ScoringConfig = {}
): BallScoringResult {
  const maxLegalBalls = config.maxLegalBalls ?? DEFAULT_MAX_LEGAL_BALLS;

  validateStateAndOutcome(state, outcome, maxLegalBalls);

  const isLegal = isLegalDelivery(outcome.extraType);
  const { overNumber, ballInOver } = getOverAndBall(state.legalBalls);
  const totalRuns = outcome.batsmanRuns + outcome.extraRuns;

  const nextLegalBalls = state.legalBalls + (isLegal ? 1 : 0);
  const nextTotalRuns = state.totalRuns + totalRuns;
  const nextWickets = state.wickets + (outcome.isWicket ? 1 : 0);
  const isEndOfOver = isLegal && nextLegalBalls % BALLS_PER_OVER === 0;
  const isCompleted = nextWickets >= MAX_WICKETS || nextLegalBalls >= maxLegalBalls;

  return {
    ball: {
      overNumber,
      ballInOver,
      batsmanRuns: outcome.batsmanRuns,
      extraRuns: outcome.extraRuns,
      totalRuns,
      extraType: outcome.extraType,
      isLegal,
      isWicket: outcome.isWicket,
      wicketType: outcome.wicketType,
      commentary: outcome.commentary ?? null,
    },
    nextInnings: {
      totalRuns: nextTotalRuns,
      wickets: nextWickets,
      legalBalls: nextLegalBalls,
      isCompleted,
    },
    isEndOfOver,
  };
}
