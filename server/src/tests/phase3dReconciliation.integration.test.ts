/**
 * Real PostgreSQL Integration Tests for Phase 3D: Durable Prediction Settlement Recovery.
 *
 * Tests:
 * 1. Completed over with skipped settlement is recovered by reconciliation.
 * 2. Completed innings with a partial final over is recovered safely.
 * 3. Incomplete over in an active innings remains unsettled after restart/reconcile.
 * 4. Repeated & concurrent reconciliation never awards duplicate points.
 * 5. Stale fencing epoch is rejected transactionally during reconciliation.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { MatchStatus, PrismaClient } from '@prisma/client';
import { AuthService } from '../modules/auth/auth.service';
import { PrismaUserRepository } from '../modules/auth/prismaUser.repository';
import { recordBallForMatch } from '../modules/balls/ball.service';
import { PredictionService } from '../modules/predictions/prediction.service';
import {
  PredictionReconciliationScheduler,
  reconcilePendingPredictions,
} from '../modules/predictions/predictionReconciliation';
import { PrismaPredictionRepository } from '../modules/predictions/prismaPrediction.repository';
import { assertAndAdvanceFence, StaleLeaderError } from '../utils/fencing';

const JWT_SECRET = 'phase3d-reconcile-jwt-secret-at-least-32-chars';
const MATCH_STD = 'phase3d-std-match';
const MATCH_PARTIAL = 'phase3d-partial-match';
const MATCH_INCOMPLETE = 'phase3d-incomplete-match';
const FENCE_KEY = `krikbuzz:test:reconcile:${Date.now()}`;

describe('Phase 3D — Durable Prediction Settlement Recovery (PostgreSQL Integration)', () => {
  const prisma = new PrismaClient();
  let userId = '';
  let predictionService: PredictionService;

  before(async () => {
    await prisma.$connect();
    await prisma.match.deleteMany({
      where: { id: { in: [MATCH_STD, MATCH_PARTIAL, MATCH_INCOMPLETE] } },
    });
    await prisma.user.deleteMany({
      where: { email: { endsWith: '@phase3d.krikbuzz.dev' } },
    });

    const auth = new AuthService(new PrismaUserRepository(prisma), JWT_SECRET);
    const fan = await auth.signup({
      name: 'Recovery Fan',
      email: 'fan@phase3d.krikbuzz.dev',
      password: 'password123',
    });
    userId = fan.user.id;
    predictionService = new PredictionService(new PrismaPredictionRepository(prisma));

    // Create 3 matches: standard complete over, partial completed innings, incomplete active over.
    for (const id of [MATCH_STD, MATCH_PARTIAL, MATCH_INCOMPLETE]) {
      await prisma.match.create({
        data: {
          id,
          title: `Test ${id}`,
          teamA: 'India',
          teamB: 'Australia',
          venue: 'MCG',
          status: MatchStatus.UPCOMING,
          currentInnings: 1,
        },
      });
      await prisma.innings.create({
        data: {
          matchId: id,
          inningsNumber: 1,
          battingTeam: 'India',
          bowlingTeam: 'Australia',
        },
      });
    }

    // Predictions for over 0 on all 3 matches.
    await predictionService.submitPrediction({
      userId,
      userName: 'Recovery Fan',
      matchId: MATCH_STD,
      inningsNumber: 1,
      overNumber: 0,
      bucket: '6-10', // 6 runs -> exact 10 pts
    });
    await predictionService.submitPrediction({
      userId,
      userName: 'Recovery Fan',
      matchId: MATCH_PARTIAL,
      inningsNumber: 1,
      overNumber: 0,
      bucket: '0-5', // 2 runs -> exact 10 pts
    });
    await predictionService.submitPrediction({
      userId,
      userName: 'Recovery Fan',
      matchId: MATCH_INCOMPLETE,
      inningsNumber: 1,
      overNumber: 0,
      bucket: '0-5', // must stay unsettled!
    });

    // MATCH_STD: 6 legal singles (total 6 runs, complete over) — intentionally NOT settled.
    for (let i = 0; i < 6; i++) {
      await recordBallForMatch(MATCH_STD, () => ({
        batsmanRuns: 1,
        extraRuns: 0,
        extraType: null,
        isWicket: false,
        wicketType: null,
        commentary: 'single',
      }));
    }

    // MATCH_PARTIAL: 2 legal balls totaling 2 runs, then mark innings durably COMPLETED.
    for (let i = 0; i < 2; i++) {
      await recordBallForMatch(MATCH_PARTIAL, () => ({
        batsmanRuns: 1,
        extraRuns: 0,
        extraType: null,
        isWicket: false,
        wicketType: null,
        commentary: 'single',
      }));
    }
    await prisma.innings.update({
      where: { matchId_inningsNumber: { matchId: MATCH_PARTIAL, inningsNumber: 1 } },
      data: { isCompleted: true },
    });

    // MATCH_INCOMPLETE: only 3 legal balls in an active innings.
    for (let i = 0; i < 3; i++) {
      await recordBallForMatch(MATCH_INCOMPLETE, () => ({
        batsmanRuns: 1,
        extraRuns: 0,
        extraType: null,
        isWicket: false,
        wicketType: null,
        commentary: 'single',
      }));
    }
  });

  after(async () => {
    await prisma.match.deleteMany({
      where: { id: { in: [MATCH_STD, MATCH_PARTIAL, MATCH_INCOMPLETE] } },
    });
    await prisma.user.deleteMany({
      where: { email: { endsWith: '@phase3d.krikbuzz.dev' } },
    });
    await prisma.leaderFence.deleteMany({ where: { fenceKey: FENCE_KEY } });
    await prisma.$disconnect();
  });

  it('recovers completed standard over & completed partial innings, leaves incomplete over unsettled', async () => {
    // Run two concurrent reconciliations to prove multi-instance idempotency.
    const [r1, r2] = await Promise.all([
      reconcilePendingPredictions(predictionService),
      reconcilePendingPredictions(predictionService),
    ]);

    assert.ok(r1.settledPredictions + r2.settledPredictions >= 2);

    const stdPred = await prisma.prediction.findFirst({ where: { matchId: MATCH_STD } });
    const partialPred = await prisma.prediction.findFirst({ where: { matchId: MATCH_PARTIAL } });
    const incompletePred = await prisma.prediction.findFirst({
      where: { matchId: MATCH_INCOMPLETE },
    });

    assert.ok(stdPred?.settledAt);
    assert.equal(stdPred?.points, 10);
    assert.ok(partialPred?.settledAt);
    assert.equal(partialPred?.points, 10);
    assert.equal(incompletePred?.settledAt, null);

    // Repeat run is a safe no-op for our test matches.
    await reconcilePendingPredictions(predictionService);
    const stdAfter = await prisma.prediction.findFirst({ where: { matchId: MATCH_STD } });
    assert.equal(stdAfter?.points, 10);
  });

  it('rejects stale fencing epoch during reconciliation and shuts down scheduler cleanly', async () => {
    await prisma.$transaction((tx) =>
      assertAndAdvanceFence(tx, { fenceKey: FENCE_KEY, epoch: 5, ownerId: 'new-reconciler' })
    );

    // Add a fresh unsettled complete over to trigger a fenced write attempt.
    await prisma.prediction.updateMany({
      where: { matchId: MATCH_STD },
      data: { settledAt: null, points: 0, actualRuns: null },
    });

    await assert.rejects(
      () =>
        reconcilePendingPredictions(predictionService, {
          fencing: { fenceKey: FENCE_KEY, epoch: 4, ownerId: 'stale-reconciler' },
        }),
      (err: unknown) => err instanceof StaleLeaderError
    );

    // Scheduler starts and stops gracefully.
    const scheduler = new PredictionReconciliationScheduler(predictionService, {
      intervalMs: 60_000,
    });
    scheduler.start();
    assert.equal(scheduler.running, true);
    await scheduler.stop();
    assert.equal(scheduler.running, false);
  });
});
