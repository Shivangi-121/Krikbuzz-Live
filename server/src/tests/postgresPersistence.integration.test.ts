/**
 * PostgreSQL Integration Tests for User, Prediction, Leaderboard, and Chat persistence.
 *
 * Requires a live PostgreSQL instance configured via DATABASE_URL in server/.env.
 * Run with: npm run test:integration
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { MatchStatus, PrismaClient } from '@prisma/client';
import { AppError } from '../middleware/errorHandler';
import { AuthService } from '../modules/auth/auth.service';
import { PrismaUserRepository } from '../modules/auth/prismaUser.repository';
import { ChatService } from '../modules/chat/chat.service';
import { PrismaChatRepository } from '../modules/chat/prismaChat.repository';
import { PredictionService } from '../modules/predictions/prediction.service';
import { PrismaPredictionRepository } from '../modules/predictions/prismaPrediction.repository';

const JWT_SECRET = 'integration-test-jwt-secret-at-least-32-chars';
const TEST_MATCH_ID = 'pg-integration-test-match';

describe('PostgreSQL Persistence Integration Tests', () => {
  let prisma: PrismaClient;
  let dbReachable = false;

  before(async () => {
    prisma = new PrismaClient();
    try {
      await prisma.$connect();
      await prisma.$queryRaw`SELECT 1`;
      dbReachable = true;

      // Clean up any leftover data from a previous interrupted run.
      await prisma.match.deleteMany({ where: { id: TEST_MATCH_ID } });
      await prisma.user.deleteMany({
        where: { email: { endsWith: '@pg-integration.krikbuzz.dev' } },
      });

      await prisma.match.create({
        data: {
          id: TEST_MATCH_ID,
          title: 'Integration Test Match',
          teamA: 'India',
          teamB: 'Australia',
          venue: 'MCG',
          status: MatchStatus.LIVE,
          currentInnings: 1,
        },
      });
      await prisma.innings.create({
        data: {
          matchId: TEST_MATCH_ID,
          inningsNumber: 1,
          battingTeam: 'India',
          bowlingTeam: 'Australia',
          legalBalls: 12, // over 2 currently in progress
        },
      });
    } catch {
      dbReachable = false;
    }
  });

  after(async () => {
    if (dbReachable) {
      await prisma.match.deleteMany({ where: { id: TEST_MATCH_ID } });
      await prisma.user.deleteMany({
        where: { email: { endsWith: '@pg-integration.krikbuzz.dev' } },
      });
    }
    await prisma.$disconnect();
  });

  it('persists users across fresh PrismaClient instances (simulated restart)', async (t) => {
    if (!dbReachable) {
      t.skip('PostgreSQL is not reachable at DATABASE_URL');
      return;
    }

    const email = 'persist-user@pg-integration.krikbuzz.dev';
    const auth1 = new AuthService(new PrismaUserRepository(prisma), JWT_SECRET);
    const created = await auth1.signup({
      name: 'Restart Fan',
      email,
      password: 'strongpassword123',
    });
    assert.equal(created.user.role, 'USER');
    assert.equal('passwordHash' in created.user, false);

    // Simulate server restart with a brand new PrismaClient connection.
    const prisma2 = new PrismaClient();
    try {
      const auth2 = new AuthService(new PrismaUserRepository(prisma2), JWT_SECRET);
      const loggedIn = await auth2.login({ email, password: 'strongpassword123' });
      assert.equal(loggedIn.user.id, created.user.id);

      // Duplicate email rejected with 409.
      await assert.rejects(
        () => auth2.signup({ name: 'Dup', email, password: 'strongpassword123' }),
        (err: unknown) => err instanceof AppError && err.statusCode === 409
      );
    } finally {
      await prisma2.$disconnect();
    }
  });

  it('handles concurrent duplicate predictions and persists leaderboard scores', async (t) => {
    if (!dbReachable) {
      t.skip('PostgreSQL is not reachable at DATABASE_URL');
      return;
    }

    const userRepo = new PrismaUserRepository(prisma);
    const auth = new AuthService(userRepo, JWT_SECRET);
    const fan = await auth.signup({
      name: 'Predictor One',
      email: 'predictor1@pg-integration.krikbuzz.dev',
      password: 'strongpassword123',
    });

    const predService = new PredictionService(new PrismaPredictionRepository(prisma));

    // Locked over (legalBalls=12 -> current over 2) must fail with 409.
    await assert.rejects(
      () =>
        predService.submitPrediction({
          userId: fan.user.id,
          userName: fan.user.name,
          matchId: TEST_MATCH_ID,
          inningsNumber: 1,
          overNumber: 2,
          bucket: '6-10',
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 409
    );

    // Fire two concurrent submissions for the exact same over.
    const results = await Promise.allSettled([
      predService.submitPrediction({
        userId: fan.user.id,
        userName: fan.user.name,
        matchId: TEST_MATCH_ID,
        inningsNumber: 1,
        overNumber: 4,
        bucket: '6-10',
      }),
      predService.submitPrediction({
        userId: fan.user.id,
        userName: fan.user.name,
        matchId: TEST_MATCH_ID,
        inningsNumber: 1,
        overNumber: 4,
        bucket: '11+',
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);

    // Settle over 4 with 8 runs (exact match for 6-10 -> 10 pts, adjacent -> 3 pts).
    const settled = await predService.settleOver(TEST_MATCH_ID, 1, 4, 8);
    assert.equal(settled, 1);

    const leaderboard = await predService.getLeaderboard(TEST_MATCH_ID);
    assert.equal(leaderboard.length, 1);
    assert.equal(leaderboard[0].userId, fan.user.id);
    assert.ok(leaderboard[0].totalPoints === 10 || leaderboard[0].totalPoints === 3);
  });

  it('persists approved chat messages in order and never stores rejected ones', async (t) => {
    if (!dbReachable) {
      t.skip('PostgreSQL is not reachable at DATABASE_URL');
      return;
    }

    const auth = new AuthService(new PrismaUserRepository(prisma), JWT_SECRET);
    const fan = await auth.signup({
      name: 'Chat Fan',
      email: 'chatfan@pg-integration.krikbuzz.dev',
      password: 'strongpassword123',
    });

    const chatService = new ChatService({ repository: new PrismaChatRepository(prisma) });

    // Rejected message must throw 422 and NOT be persisted.
    await assert.rejects(
      () =>
        chatService.postMessage({
          matchId: TEST_MATCH_ID,
          userId: fan.user.id,
          userName: fan.user.name,
          text: 'you are a fucking bastard',
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 422
    );

    await chatService.postMessage({
      matchId: TEST_MATCH_ID,
      userId: fan.user.id,
      userName: fan.user.name,
      text: 'First clean message',
    });
    await chatService.postMessage({
      matchId: TEST_MATCH_ID,
      userId: fan.user.id,
      userName: fan.user.name,
      text: 'Second clean message',
    });

    const messages = await chatService.listMessages(TEST_MATCH_ID);
    assert.equal(messages.length, 2);
    assert.equal(messages[0].text, 'First clean message');
    assert.equal(messages[1].text, 'Second clean message');
  });
});
