import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyDeliveryToInnings, type InningsScoreState } from '../modules/balls/scoring.engine';
import { generateDeliveryOutcome } from './outcomeGenerator';

describe('generateDeliveryOutcome', () => {
  it('always produces outcomes accepted by the scoring engine', () => {
    let state: InningsScoreState = {
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      isCompleted: false,
    };

    // Simulate 1,000 deliveries across fresh innings to ensure zero impossible combinations.
    for (let i = 0; i < 1000; i++) {
      if (state.isCompleted) {
        state = { totalRuns: 0, wickets: 0, legalBalls: 0, isCompleted: false };
      }

      const outcome = generateDeliveryOutcome();
      const result = applyDeliveryToInnings(state, outcome, { maxLegalBalls: 120 });

      assert.equal(result.ball.totalRuns, outcome.batsmanRuns + outcome.extraRuns);
      state = result.nextInnings;
    }
  });
});
