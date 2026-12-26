import assert from 'node:assert/strict';
import http from 'http';
import { after, describe, it } from 'node:test';
import { MatchSource, MatchStatus } from '@prisma/client';
import { prisma } from '../config/database';
import {
  ensureDemoMatchExists,
  getBallsSince,
  recordBallForMatch,
} from '../modules/balls/ball.service';
import type { DeliveryOutcome } from '../modules/balls/scoring.engine';
import { assertAndAdvanceFence, StaleLeaderError } from '../utils/fencing';
import { SocketHub, type SequencedRealtimeEvent } from '../websocket/socketHub';

const dotOutcome = (): DeliveryOutcome => ({
  batsmanRuns: 1,
  extraRuns: 0,
  extraType: null,
  isLegal: true,
  isWicket: false,
  wicketType: null,
  commentary: 'Single taken.',
});

const TEST_MATCH_ID = `demo-cycle-test-${Date.now()}`;
const TEST_FENCE_KEY = `krikbuzz:test:demo-cycle-fence:${Date.now()}`;
const REAL_MATCH_ID = `real-isolation-test-${Date.now()}`;

after(async () => {
  await prisma.ball.deleteMany({ where: { matchId: { in: [TEST_MATCH_ID, REAL_MATCH_ID] } } });
  await prisma.innings.deleteMany({ where: { matchId: { in: [TEST_MATCH_ID, REAL_MATCH_ID] } } });
  await prisma.match.deleteMany({ where: { id: { in: [TEST_MATCH_ID, REAL_MATCH_ID] } } });
  await prisma.leaderFence.deleteMany({ where: { fenceKey: TEST_FENCE_KEY } });
  await prisma.$disconnect();
});

describe('Always-Live Demo Match Cycling & Isolation (PostgreSQL)', () => {
  it('idempotently creates demo match and cycles seamlessly across innings with monotonic seq', async () => {
    await ensureDemoMatchExists(TEST_MATCH_ID);
    await ensureDemoMatchExists(TEST_MATCH_ID); // idempotent repeat

    const created = await prisma.match.findUnique({ where: { id: TEST_MATCH_ID } });
    assert.ok(created);
    assert.equal(created.source, MatchSource.DEMO);
    assert.equal(created.status, MatchStatus.LIVE);

    // Create a separate PROVIDER match to verify zero cross-contamination
    await prisma.match.create({
      data: {
        id: REAL_MATCH_ID,
        title: 'Real Test Match',
        teamA: 'Real A',
        teamB: 'Real B',
        venue: 'Test Ground',
        source: MatchSource.PROVIDER,
        status: MatchStatus.LIVE,
        currentInnings: 1,
      },
    });

    // Play 6 legal balls per innings (1 over) so we transition 1 -> 2 -> 3 -> 4 cleanly
    const emittedSeqs: number[] = [];
    const server = http.createServer();
    const hub = new SocketHub(server, ['*'], {
      replayBalls: async (matchId, since, limit) => {
        const balls = await getBallsSince(matchId, since, limit);
        return balls.map((ball) => ({
          seq: ball.seq,
          type: 'ball' as const,
          matchSource: 'DEMO_SIMULATOR' as const,
          matchId,
          timestamp: new Date().toISOString(),
          payload: { ball },
        }));
      },
    });
    await new Promise<void>((r) => server.listen(0, r));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind port');

    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws?matchId=${TEST_MATCH_ID}&since=0`);
    const wsSeqs: number[] = [];
    ws.addEventListener('message', (ev) => {
      const parsed = JSON.parse(String(ev.data)) as SequencedRealtimeEvent;
      if (parsed.type === 'ball') wsSeqs.push(parsed.seq);
    });
    await new Promise<void>((r) => ws.addEventListener('open', () => r(), { once: true }));

    try {
      // 13 balls = 6 (inn 1) + 6 (inn 2, cycle 1 end) + 1 (inn 3, cycle 2 start!)
      for (let i = 0; i < 13; i++) {
        const res = await recordBallForMatch(TEST_MATCH_ID, dotOutcome, {
          maxLegalBalls: 6,
          cycleOnComplete: true,
        });
        assert.ok(res);
        assert.equal(res.matchStatus, MatchStatus.LIVE, 'demo match must stay LIVE across cycles');
        emittedSeqs.push(res.ball.seq);
        hub.broadcastDemoBall(TEST_MATCH_ID, res);
      }

      await new Promise((r) => setTimeout(r, 150));

      assert.deepEqual(emittedSeqs, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
      assert.deepEqual(wsSeqs, emittedSeqs);

      // Verify persisted match stayed LIVE and transitioned to innings 3 (Cycle 2, teamA batting)
      const afterCycle = await prisma.match.findUnique({ where: { id: TEST_MATCH_ID } });
      assert.equal(afterCycle?.status, MatchStatus.LIVE);
      assert.equal(afterCycle?.currentInnings, 3);

      const inn3 = await prisma.innings.findUnique({
        where: { matchId_inningsNumber: { matchId: TEST_MATCH_ID, inningsNumber: 3 } },
      });
      assert.ok(inn3);
      assert.equal(inn3.battingTeam, 'India');
      assert.equal(inn3.legalBalls, 1);

      // Verify restart recovery from a COMPLETED status still cycles cleanly
      await prisma.match.update({
        where: { id: TEST_MATCH_ID },
        data: { status: MatchStatus.COMPLETED },
      });
      const recovered = await recordBallForMatch(TEST_MATCH_ID, dotOutcome, {
        maxLegalBalls: 6,
        cycleOnComplete: true,
      });
      assert.ok(recovered);
      assert.equal(recovered.ball.seq, 14);
      assert.equal(recovered.matchStatus, MatchStatus.LIVE);

      // Verify fencing rejects stale leaders during cycling writes
      await prisma.$transaction((tx) =>
        assertAndAdvanceFence(tx, { fenceKey: TEST_FENCE_KEY, epoch: 2, ownerId: 'owner-2' })
      );
      await assert.rejects(
        () =>
          recordBallForMatch(TEST_MATCH_ID, dotOutcome, {
            maxLegalBalls: 6,
            cycleOnComplete: true,
            fencing: { fenceKey: TEST_FENCE_KEY, epoch: 1, ownerId: 'owner-1' },
          }),
        (err: unknown) => err instanceof StaleLeaderError
      );

      // Verify real provider match received ZERO demo balls
      const realBalls = await prisma.ball.count({ where: { matchId: REAL_MATCH_ID } });
      assert.equal(realBalls, 0);
    } finally {
      ws.close();
      await hub.close();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
