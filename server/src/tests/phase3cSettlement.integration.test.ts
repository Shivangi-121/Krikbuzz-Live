/**
 * Real PostgreSQL Integration Tests for Phase 3C: Prediction Settlement Automation.
 *
 * Tests:
 * 1. Exact (10), adjacent (3), and incorrect (0) scoring
 * 2. Wides & no-balls add runs without incrementing legal balls
 * 3. Byes & leg-byes increment legal balls and add runs
 * 4. Incomplete over is NOT settled
 * 5. Completed over settles accurately from persisted balls
 * 6. Duplicate settlement is a safe no-op (0 rows updated)
 * 7. Concurrent settlement attempts award points strictly once
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { ExtraType, MatchStatus, PrismaClient } from '@prisma/client';
import { AuthService } from '../modules/auth/auth.service';
import { PrismaUserRepository } from '../modules/auth/prismaUser.repository';
import { recordBallForMatch } from '../modules/balls/ball.service';
import { settleCompletedOverFromPersistedBalls } from '../modules/predictions/overSettlement';
import { PredictionService } from '../modules/predictions/prediction.service';
import { PrismaPredictionRepository } from '../modules/predictions/prismaPrediction.repository';

const JWT_SECRET = 'phase3c-integration-jwt-secret-at-least-32-chars';
const MATCH_ID = 'phase3c-settlement-match';

describe('Phase 3C — Prediction Settlement Automation (PostgreSQL Integration)', () => {
  const prisma = new PrismaClient();
  let exactUserId = '';
  let adjacentUserId = '';
  let wrongUserId = '';
  let predictionService: PredictionService;

  before(async () => {
    await prisma.$connect();
    await prisma.match.deleteMany({ where: { id: MATCH_ID } });
    await prisma.user.deleteMany({
      where: { email: { endsWith: '@phase3c.krikbuzz.dev' } },
    });

    await prisma.match.create({
      data: {
        id: MATCH_ID,
        title: 'Phase 3C Settlement Test',
        teamA: 'India',
        teamB: 'England',
        venue: 'Wankhede',
        status: MatchStatus.UPCOMING,
        currentInnings: 1,
      },
    });
    await prisma.innings.create({
      data: {
        matchId: MATCH_ID,
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'England',
      },
    });

    const auth = new AuthService(new PrismaUserRepository(prisma), JWT_SECRET);
    const u1 = await auth.signup({
      name: 'Exact Fan',
      email: 'exact@phase3c.krikbuzz.dev',
      password: 'password123',
    });
    const u2 = await auth.signup({
      name: 'Adjacent Fan',
      email: 'adjacent@phase3c.krikbuzz.dev',
      password: 'password123',
    });
    const u3 = await auth.signup({
      name: 'Wrong Fan',
      email: 'wrong@phase3c.krikbuzz.dev',
      password: 'password123',
    });
    exactUserId = u1.user.id;
    adjacentUserId = u2.user.id;
    wrongUserId = u3.user.id;

    predictionService = new PredictionService(new PrismaPredictionRepository(prisma));

    // Over 0 will score: 1(wide) + 2(no-ball: 1 bat + 1 extra) + 1(bye) + 2(leg-bye) + 4 + 0 + 0 + 1 = 11 runs (bucket '11+')
    await predictionService.submitPrediction({
      userId: exactUserId,
      userName: 'Exact Fan',
      matchId: MATCH_ID,
      inningsNumber: 1,
      overNumber: 0,
      bucket: '11+', // exact -> 10 pts
    });
    await predictionService.submitPrediction({
      userId: adjacentUserId,
      userName: 'Adjacent Fan',
      matchId: MATCH_ID,
      inningsNumber: 1,
      overNumber: 0,
      bucket: '6-10', // adjacent -> 3 pts
    });
    await predictionService.submitPrediction({
      userId: wrongUserId,
      userName: 'Wrong Fan',
      matchId: MATCH_ID,
      inningsNumber: 1,
      overNumber: 0,
      bucket: '0-5', // incorrect -> 0 pts
    });
  });

  after(async () => {
    await prisma.match.deleteMany({ where: { id: MATCH_ID } });
    await prisma.user.deleteMany({
      where: { email: { endsWith: '@phase3c.krikbuzz.dev' } },
    });
    await prisma.$disconnect();
  });

  it('refuses to settle an incomplete over with wides and no-balls', async () => {
    // Illegal deliveries: WIDE (+1) and NO_BALL (+2) -> 0 legal balls, 3 runs.
    await recordBallForMatch(MATCH_ID, () => ({
      batsmanRuns: 0,
      extraRuns: 1,
      extraType: ExtraType.WIDE,
      isWicket: false,
      wicketType: null,
      commentary: 'wide',
    }));
    await recordBallForMatch(MATCH_ID, () => ({
      batsmanRuns: 1,
      extraRuns: 1,
      extraType: ExtraType.NO_BALL,
      isWicket: false,
      wicketType: null,
      commentary: 'no ball',
    }));

    // 5 legal deliveries: BYE(1), LEG_BYE(2), 4, 0, 0
    await recordBallForMatch(MATCH_ID, () => ({
      batsmanRuns: 0,
      extraRuns: 1,
      extraType: ExtraType.BYE,
      isWicket: false,
      wicketType: null,
      commentary: 'bye',
    }));
    await recordBallForMatch(MATCH_ID, () => ({
      batsmanRuns: 0,
      extraRuns: 2,
      extraType: ExtraType.LEG_BYE,
      isWicket: false,
      wicketType: null,
      commentary: 'leg bye',
    }));
    await recordBallForMatch(MATCH_ID, () => ({
      batsmanRuns: 4,
      extraRuns: 0,
      extraType: null,
      isWicket: false,
      wicketType: null,
      commentary: 'four',
    }));
    await recordBallForMatch(MATCH_ID, () => ({
      batsmanRuns: 0,
      extraRuns: 0,
      extraType: null,
      isWicket: false,
      wicketType: null,
      commentary: 'dot',
    }));
    await recordBallForMatch(MATCH_ID, () => ({
      batsmanRuns: 0,
      extraRuns: 0,
      extraType: null,
      isWicket: false,
      wicketType: null,
      commentary: 'dot',
    }));

    const outcome = await settleCompletedOverFromPersistedBalls(
      predictionService,
      MATCH_ID,
      1,
      0
    );
    assert.equal(outcome.skippedReason, 'incomplete_over');
    assert.equal(outcome.legalBallsInOver, 5);
    assert.equal(outcome.totalOverRuns, 10);
    assert.equal(outcome.settledCount, 0);
  });

  it('settles completed over exactly once under concurrent calls with accurate leaderboard', async () => {
    // 6th legal delivery: +1 run -> total over runs = 11 (bucket '11+')
    const sixth = await recordBallForMatch(MATCH_ID, () => ({
      batsmanRuns: 1,
      extraRuns: 0,
      extraType: null,
      isWicket: false,
      wicketType: null,
      commentary: 'single to finish over',
    }));
    assert.ok(sixth);
    assert.equal(sixth.isEndOfOver, true);

    // Fire 5 concurrent settlement attempts!
    const outcomes = await Promise.all(
      Array.from({ length: 5 }, () =>
        settleCompletedOverFromPersistedBalls(predictionService, MATCH_ID, 1, 0)
      )
    );

    const totalSettledAcrossAllCallers = outcomes.reduce(
      (sum, o) => sum + o.settledCount,
      0
    );
    assert.equal(totalSettledAcrossAllCallers, 3);
    assert.equal(outcomes[0].totalOverRuns, 11);
    assert.equal(outcomes[0].legalBallsInOver, 6);

    // Duplicate call after completion must settle 0 rows.
    const dup = await settleCompletedOverFromPersistedBalls(
      predictionService,
      MATCH_ID,
      1,
      0
    );
    assert.equal(dup.settledCount, 0);

    // Verify leaderboard points: Exact=10, Adjacent=3, Wrong=0.
    const leaderboard = await predictionService.getLeaderboard(MATCH_ID);
    assert.equal(leaderboard.length, 3);
    const byUser = new Map(leaderboard.map((e) => [e.userId, e.totalPoints]));
    assert.equal(byUser.get(exactUserId), 10);
    assert.equal(byUser.get(adjacentUserId), 3);
    assert.equal(byUser.get(wrongUserId), 0);
  });
});
