import type { WicketType } from '@prisma/client';
import type { DeliveryOutcome } from '../modules/balls/scoring.engine';

type OutcomeKind =
  | 'DOT'
  | 'SINGLE'
  | 'DOUBLE'
  | 'TRIPLE'
  | 'FOUR'
  | 'SIX'
  | 'WIDE'
  | 'NO_BALL'
  | 'BYE'
  | 'LEG_BYE'
  | 'WICKET';

interface WeightedChoice<T> {
  value: T;
  weight: number;
}

/**
 * Realistic T20 outcome weights (sum = 100.0).
 * Produces ~8.0–8.5 run rate and ~1 wicket every 25 balls on average.
 */
const OUTCOME_WEIGHTS: ReadonlyArray<WeightedChoice<OutcomeKind>> = [
  { value: 'DOT', weight: 30 },
  { value: 'SINGLE', weight: 30 },
  { value: 'DOUBLE', weight: 9 },
  { value: 'TRIPLE', weight: 1 },
  { value: 'FOUR', weight: 11 },
  { value: 'SIX', weight: 5 },
  { value: 'WIDE', weight: 4 },
  { value: 'NO_BALL', weight: 2 },
  { value: 'BYE', weight: 1.5 },
  { value: 'LEG_BYE', weight: 2.5 },
  { value: 'WICKET', weight: 4 },
];

const WICKET_TYPE_WEIGHTS: ReadonlyArray<WeightedChoice<WicketType>> = [
  { value: 'CAUGHT', weight: 52 },
  { value: 'BOWLED', weight: 20 },
  { value: 'LBW', weight: 14 },
  { value: 'RUN_OUT', weight: 8 },
  { value: 'STUMPED', weight: 4 },
  { value: 'HIT_WICKET', weight: 2 },
];

const NO_BALL_BATSMAN_RUNS: ReadonlyArray<WeightedChoice<number>> = [
  { value: 0, weight: 40 },
  { value: 1, weight: 30 },
  { value: 2, weight: 8 },
  { value: 4, weight: 16 },
  { value: 6, weight: 6 },
];

const WIDE_EXTRA_RUNS: ReadonlyArray<WeightedChoice<number>> = [
  { value: 1, weight: 86 },
  { value: 2, weight: 8 },
  { value: 5, weight: 6 }, // Wide going to the boundary
];

const BYE_EXTRA_RUNS: ReadonlyArray<WeightedChoice<number>> = [
  { value: 1, weight: 68 },
  { value: 2, weight: 16 },
  { value: 4, weight: 16 },
];

function pickWeighted<T>(choices: ReadonlyArray<WeightedChoice<T>>, rng: () => number): T {
  const totalWeight = choices.reduce((sum, item) => sum + item.weight, 0);
  const threshold = rng() * totalWeight;
  let cumulative = 0;

  for (const choice of choices) {
    cumulative += choice.weight;
    if (threshold < cumulative) {
      return choice.value;
    }
  }
  return choices[choices.length - 1].value;
}

/**
 * Generates a realistic cricket delivery outcome.
 * Accepts a custom RNG function for deterministic testing.
 */
export function generateDeliveryOutcome(rng: () => number = Math.random): DeliveryOutcome {
  const kind = pickWeighted(OUTCOME_WEIGHTS, rng);

  switch (kind) {
    case 'DOT':
      return { batsmanRuns: 0, extraRuns: 0, extraType: null, isWicket: false, wicketType: null };
    case 'SINGLE':
      return { batsmanRuns: 1, extraRuns: 0, extraType: null, isWicket: false, wicketType: null };
    case 'DOUBLE':
      return { batsmanRuns: 2, extraRuns: 0, extraType: null, isWicket: false, wicketType: null };
    case 'TRIPLE':
      return { batsmanRuns: 3, extraRuns: 0, extraType: null, isWicket: false, wicketType: null };
    case 'FOUR':
      return { batsmanRuns: 4, extraRuns: 0, extraType: null, isWicket: false, wicketType: null };
    case 'SIX':
      return { batsmanRuns: 6, extraRuns: 0, extraType: null, isWicket: false, wicketType: null };
    case 'WIDE':
      return {
        batsmanRuns: 0,
        extraRuns: pickWeighted(WIDE_EXTRA_RUNS, rng),
        extraType: 'WIDE',
        isWicket: false,
        wicketType: null,
      };
    case 'NO_BALL':
      return {
        batsmanRuns: pickWeighted(NO_BALL_BATSMAN_RUNS, rng),
        extraRuns: 1,
        extraType: 'NO_BALL',
        isWicket: false,
        wicketType: null,
      };
    case 'BYE':
      return {
        batsmanRuns: 0,
        extraRuns: pickWeighted(BYE_EXTRA_RUNS, rng),
        extraType: 'BYE',
        isWicket: false,
        wicketType: null,
      };
    case 'LEG_BYE':
      return {
        batsmanRuns: 0,
        extraRuns: pickWeighted(BYE_EXTRA_RUNS, rng),
        extraType: 'LEG_BYE',
        isWicket: false,
        wicketType: null,
      };
    case 'WICKET':
      return {
        batsmanRuns: 0,
        extraRuns: 0,
        extraType: null,
        isWicket: true,
        wicketType: pickWeighted(WICKET_TYPE_WEIGHTS, rng),
      };
  }
}
