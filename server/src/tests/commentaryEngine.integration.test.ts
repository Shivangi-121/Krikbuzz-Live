import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { MatchSource, MatchStatus } from '@prisma/client';
import { prisma } from '../config/database';
import { recordBallForMatch } from '../modules/balls/ball.service';
import type { DeliveryOutcome } from '../modules/balls/scoring.engine';
import { PrismaBallCommentaryRepository } from '../modules/commentary/commentary.repository';
import { CommentaryEngineService } from '../modules/commentary/commentaryEngine.service';
import type { CommentaryGenerationClient } from '../modules/commentary/commentary.types';
import { normalizeDeliveryEvent } from '../modules/commentary/commentaryEvent.service';
import { assertAndAdvanceFence } from '../utils/fencing';

const TEST_MATCH_ID = `gemini-comm-int-${Date.now()}`;
const TEST_FENCE_KEY = `krikbuzz:test:gemini-comm-fence:${Date.now()}`;

const fourOutcome = (): DeliveryOutcome => ({
  batsmanRuns: 4,
  extraRuns: 0,
  extraType: null,
  isLegal: true,
  isWicket: false,
  wicketType: null,
  commentary: null,
});

after(async () => {
  await prisma.ball.deleteMany({ where: { matchId: TEST_MATCH_ID } });
  await prisma.innings.deleteMany({ where: { matchId: TEST_MATCH_ID } });
  await prisma.match.deleteMany({ where: { id: TEST_MATCH_ID } });
  await prisma.leaderFence.deleteMany({ where: { fenceKey: TEST_FENCE_KEY } });
  await prisma.$disconnect();
});

describe('Gemini AI Commentary Engine (PostgreSQL integration)', () => {
  it('persists commentary idempotently once, survives duplicates, and rejects stale fence', async () => {
    await prisma.match.create({
      data: {
        id: TEST_MATCH_ID,
        title: 'Integration Commentary Match',
        teamA: 'India',
        teamB: 'England',
        venue: 'Test Venue',
        status: MatchStatus.LIVE,
        source: MatchSource.DEMO,
        currentInnings: 1,
      },
    });
    await prisma.innings.create({
      data: {
        matchId: TEST_MATCH_ID,
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'England',
      },
    });

    const ballResult = await recordBallForMatch(TEST_MATCH_ID, fourOutcome);
    assert.ok(ballResult);

    let geminiCalls = 0;
    const fakeGemini: CommentaryGenerationClient = {
      model: 'gemini-3.5-flash-lite',
      isConfigured: () => true,
      generateCommentary: async () => {
        geminiCalls += 1;
        return 'Cracking boundary through the off side for four!';
      },
    };

    const repo = new PrismaBallCommentaryRepository();
    const engine = new CommentaryEngineService({
      client: fakeGemini,
      repository: repo,
      enabled: true,
      language: 'english',
      policy: 'highlights',
      demoEnabled: true,
      maxConcurrency: 1,
      maxQueueSize: 5,
      maxPerMatch: 5,
    });

    const ev = normalizeDeliveryEvent({
      matchId: TEST_MATCH_ID,
      externalMatchId: null,
      inningsNumber: ballResult.ball.inningsNumber,
      overNumber: ballResult.ball.overNumber,
      ballNumber: ballResult.ball.ballInOver,
      providerDeliveryId: null,
      battingTeam: ballResult.innings.battingTeam,
      bowlingTeam: ballResult.innings.bowlingTeam,
      batter: null,
      bowler: null,
      batsmanRuns: ballResult.ball.batsmanRuns,
      extraRuns: ballResult.ball.extraRuns,
      extraType: null,
      isWicket: false,
      wicketType: null,
      isEndOfOver: false,
      eventTimestamp: new Date().toISOString(),
      sourceProvider: 'demo_simulator',
      seq: ballResult.ball.seq,
    });

    const first = await engine.processEvent(ev);
    const duplicate = await engine.processEvent(ev);

    assert.ok(first);
    assert.equal(duplicate, null);
    assert.equal(geminiCalls, 1);

    const stored = await engine.listMatchCommentary(TEST_MATCH_ID);
    assert.equal(stored.length, 1);
    assert.equal(stored[0].text, 'Cracking boundary through the off side for four!');

    // Advance fence to epoch 2 and verify stale epoch 1 write is rejected transactionally
    await prisma.$transaction((tx) =>
      assertAndAdvanceFence(tx, { fenceKey: TEST_FENCE_KEY, epoch: 2, ownerId: 'leader-2' })
    );

    await assert.rejects(() =>
      repo.saveCommentary(
        {
          ...first,
          eventKey: 'stale-event-key',
          text: 'Should never commit',
        },
        { fencing: { fenceKey: TEST_FENCE_KEY, epoch: 1, ownerId: 'leader-1' } }
      )
    );
  });
});
