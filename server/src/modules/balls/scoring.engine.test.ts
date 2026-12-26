import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyDeliveryToInnings,
  formatOvers,
  getOverAndBall,
  isLegalDelivery,
  type InningsScoreState,
} from './scoring.engine';

const FRESH_INNINGS: InningsScoreState = {
  totalRuns: 0,
  wickets: 0,
  legalBalls: 0,
  isCompleted: false,
};

describe('formatOvers', () => {
  it('formats integer legalBalls without floating-point errors', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(1), '0.1');
    assert.equal(formatOvers(5), '0.5');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(7), '1.1');
    assert.equal(formatOvers(119), '19.5');
    assert.equal(formatOvers(120), '20.0');
  });

  it('rejects negative or fractional legalBalls', () => {
    assert.throws(() => formatOvers(-1));
    assert.throws(() => formatOvers(1.5));
  });
});

describe('isLegalDelivery', () => {
  it('marks normal, bye, and leg-bye deliveries as legal', () => {
    assert.equal(isLegalDelivery(null), true);
    assert.equal(isLegalDelivery('BYE'), true);
    assert.equal(isLegalDelivery('LEG_BYE'), true);
  });

  it('marks wide and no-ball deliveries as illegal', () => {
    assert.equal(isLegalDelivery('WIDE'), false);
    assert.equal(isLegalDelivery('NO_BALL'), false);
  });
});

describe('getOverAndBall', () => {
  it('uses 0-indexed overNumber and 1-indexed ballInOver', () => {
    assert.deepEqual(getOverAndBall(0), { overNumber: 0, ballInOver: 1 });
    assert.deepEqual(getOverAndBall(5), { overNumber: 0, ballInOver: 6 });
    assert.deepEqual(getOverAndBall(6), { overNumber: 1, ballInOver: 1 });
    assert.deepEqual(getOverAndBall(12), { overNumber: 2, ballInOver: 1 });
  });
});

describe('applyDeliveryToInnings', () => {
  it('scores a normal boundary (4) and increments legal balls', () => {
    const result = applyDeliveryToInnings(FRESH_INNINGS, {
      batsmanRuns: 4,
      extraRuns: 0,
      extraType: null,
      isWicket: false,
      wicketType: null,
    });

    assert.equal(result.ball.overNumber, 0);
    assert.equal(result.ball.ballInOver, 1);
    assert.equal(result.ball.batsmanRuns, 4);
    assert.equal(result.ball.extraRuns, 0);
    assert.equal(result.ball.totalRuns, 4);
    assert.equal(result.ball.isLegal, true);
    assert.equal(result.ball.isWicket, false);
    assert.equal(result.nextInnings.totalRuns, 4);
    assert.equal(result.nextInnings.legalBalls, 1);
    assert.equal(result.nextInnings.wickets, 0);
    assert.equal(result.isEndOfOver, false);
    assert.equal(result.nextInnings.isCompleted, false);
  });

  it('does NOT increment legalBalls on a WIDE', () => {
    const state: InningsScoreState = {
      totalRuns: 10,
      wickets: 1,
      legalBalls: 2,
      isCompleted: false,
    };

    const result = applyDeliveryToInnings(state, {
      batsmanRuns: 0,
      extraRuns: 1,
      extraType: 'WIDE',
      isWicket: false,
      wicketType: null,
    });

    assert.equal(result.ball.isLegal, false);
    assert.equal(result.ball.totalRuns, 1);
    assert.equal(result.ball.overNumber, 0);
    assert.equal(result.ball.ballInOver, 3);
    assert.equal(result.nextInnings.legalBalls, 2);
    assert.equal(result.nextInnings.totalRuns, 11);
    assert.equal(result.isEndOfOver, false);
  });

  it('does NOT increment legalBalls on a NO_BALL and sums batsman + extra runs', () => {
    const state: InningsScoreState = {
      totalRuns: 20,
      wickets: 0,
      legalBalls: 5,
      isCompleted: false,
    };

    const result = applyDeliveryToInnings(state, {
      batsmanRuns: 4,
      extraRuns: 1,
      extraType: 'NO_BALL',
      isWicket: false,
      wicketType: null,
    });

    assert.equal(result.ball.isLegal, false);
    assert.equal(result.ball.batsmanRuns, 4);
    assert.equal(result.ball.extraRuns, 1);
    assert.equal(result.ball.totalRuns, 5);
    assert.equal(result.nextInnings.legalBalls, 5); // Still 5, NOT 6!
    assert.equal(result.nextInnings.totalRuns, 25);
    assert.equal(result.isEndOfOver, false);
  });

  it('increments legalBalls on BYE and LEG_BYE extras', () => {
    const byeResult = applyDeliveryToInnings(FRESH_INNINGS, {
      batsmanRuns: 0,
      extraRuns: 2,
      extraType: 'BYE',
      isWicket: false,
      wicketType: null,
    });
    assert.equal(byeResult.ball.isLegal, true);
    assert.equal(byeResult.nextInnings.legalBalls, 1);
    assert.equal(byeResult.nextInnings.totalRuns, 2);

    const legByeResult = applyDeliveryToInnings(byeResult.nextInnings, {
      batsmanRuns: 0,
      extraRuns: 1,
      extraType: 'LEG_BYE',
      isWicket: false,
      wicketType: null,
    });
    assert.equal(legByeResult.ball.isLegal, true);
    assert.equal(legByeResult.nextInnings.legalBalls, 2);
    assert.equal(legByeResult.nextInnings.totalRuns, 3);
  });

  it('handles end of over accurately on the 6th legal delivery', () => {
    const state: InningsScoreState = {
      totalRuns: 8,
      wickets: 0,
      legalBalls: 5,
      isCompleted: false,
    };

    const result = applyDeliveryToInnings(state, {
      batsmanRuns: 1,
      extraRuns: 0,
      extraType: null,
      isWicket: false,
      wicketType: null,
    });

    assert.equal(result.ball.overNumber, 0);
    assert.equal(result.ball.ballInOver, 6);
    assert.equal(result.nextInnings.legalBalls, 6);
    assert.equal(formatOvers(result.nextInnings.legalBalls), '1.0');
    assert.equal(result.isEndOfOver, true);
  });

  it('completes innings on the 10th wicket', () => {
    const state: InningsScoreState = {
      totalRuns: 142,
      wickets: 9,
      legalBalls: 108,
      isCompleted: false,
    };

    const result = applyDeliveryToInnings(state, {
      batsmanRuns: 0,
      extraRuns: 0,
      extraType: null,
      isWicket: true,
      wicketType: 'BOWLED',
    });

    assert.equal(result.ball.isWicket, true);
    assert.equal(result.ball.wicketType, 'BOWLED');
    assert.equal(result.nextInnings.wickets, 10);
    assert.equal(result.nextInnings.legalBalls, 109);
    assert.equal(result.nextInnings.isCompleted, true);
  });

  it('completes innings when maxLegalBalls limit is reached', () => {
    const state: InningsScoreState = {
      totalRuns: 175,
      wickets: 5,
      legalBalls: 119,
      isCompleted: false,
    };

    const result = applyDeliveryToInnings(
      state,
      {
        batsmanRuns: 6,
        extraRuns: 0,
        extraType: null,
        isWicket: false,
        wicketType: null,
      },
      { maxLegalBalls: 120 }
    );

    assert.equal(result.nextInnings.totalRuns, 181);
    assert.equal(result.nextInnings.legalBalls, 120);
    assert.equal(formatOvers(result.nextInnings.legalBalls), '20.0');
    assert.equal(result.isEndOfOver, true);
    assert.equal(result.nextInnings.isCompleted, true);
  });

  it('rejects impossible cricket states', () => {
    // Already completed innings
    assert.throws(() =>
      applyDeliveryToInnings(
        { totalRuns: 100, wickets: 10, legalBalls: 80, isCompleted: true },
        { batsmanRuns: 0, extraRuns: 0, extraType: null, isWicket: false, wicketType: null }
      )
    );

    // WIDE with batsman runs
    assert.throws(() =>
      applyDeliveryToInnings(FRESH_INNINGS, {
        batsmanRuns: 4,
        extraRuns: 1,
        extraType: 'WIDE',
        isWicket: false,
        wicketType: null,
      })
    );

    // Wicket without wicketType
    assert.throws(() =>
      applyDeliveryToInnings(FRESH_INNINGS, {
        batsmanRuns: 0,
        extraRuns: 0,
        extraType: null,
        isWicket: true,
        wicketType: null,
      })
    );

    // BOWLED on a WIDE
    assert.throws(() =>
      applyDeliveryToInnings(FRESH_INNINGS, {
        batsmanRuns: 0,
        extraRuns: 1,
        extraType: 'WIDE',
        isWicket: true,
        wicketType: 'BOWLED',
      })
    );
  });
});
