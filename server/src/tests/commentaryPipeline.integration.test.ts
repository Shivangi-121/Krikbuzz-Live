import assert from 'node:assert/strict';
import http from 'http';
import { createRequire } from 'module';
import { after, describe, it } from 'node:test';
import { MatchSource, MatchStatus } from '@prisma/client';
import { createApp } from '../app';
import { prisma } from '../config/database';
import { recordBallForMatch } from '../modules/balls/ball.service';
import type { DeliveryOutcome } from '../modules/balls/scoring.engine';
import { PrismaBallCommentaryRepository } from '../modules/commentary/commentary.repository';
import { CommentaryEngineService } from '../modules/commentary/commentaryEngine.service';
import type { CommentaryGenerationClient } from '../modules/commentary/commentary.types';
import { normalizeDeliveryEvent } from '../modules/commentary/commentaryEvent.service';
import { GeminiApiError } from '../modules/commentary/geminiCommentary.client';
import { assertAndAdvanceFence } from '../utils/fencing';
import { SocketHub, type SequencedRealtimeEvent } from '../websocket/socketHub';

const require = createRequire(import.meta.url);
const { io } = require('../../../client/node_modules/socket.io-client') as {
  io: (url: string, opts: Record<string, unknown>) => {
    on: (ev: string, fn: (...args: unknown[]) => void) => void;
    emit: (ev: string, data?: unknown) => void;
    disconnect: () => void;
  };
};

const MATCH_ID = `phase5-pipeline-${Date.now()}`;
const FENCE_KEY = `krikbuzz:test:phase5-fence:${Date.now()}`;

const fourOutcome = (): DeliveryOutcome => ({
  batsmanRuns: 4,
  extraRuns: 0,
  extraType: null,
  isLegal: true,
  isWicket: false,
  wicketType: null,
  commentary: null,
});

const dotOutcome = (): DeliveryOutcome => ({
  batsmanRuns: 0,
  extraRuns: 0,
  extraType: null,
  isLegal: true,
  isWicket: false,
  wicketType: null,
  commentary: null,
});

after(async () => {
  await prisma.ball.deleteMany({ where: { matchId: MATCH_ID } });
  await prisma.innings.deleteMany({ where: { matchId: MATCH_ID } });
  await prisma.match.deleteMany({ where: { id: MATCH_ID } });
  await prisma.leaderFence.deleteMany({ where: { fenceKey: FENCE_KEY } });
  await prisma.$disconnect();
});

describe('Phase 5 — Full Commentary Pipeline Integration (Mocked Gemini Only)', () => {
  it('routes verified delivery -> engine -> validator -> PostgreSQL -> /socket.io & /ws -> historical API and blocks all negative paths', async () => {
    await prisma.match.create({
      data: {
        id: MATCH_ID,
        title: 'India vs Australia (Phase 5 Pipeline Test)',
        teamA: 'India',
        teamB: 'Australia',
        venue: 'Test Stadium',
        status: MatchStatus.LIVE,
        source: MatchSource.DEMO,
        currentInnings: 1,
      },
    });
    await prisma.innings.create({
      data: {
        matchId: MATCH_ID,
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
      },
    });

    const ball1 = await recordBallForMatch(MATCH_ID, fourOutcome);
    const ball2 = await recordBallForMatch(MATCH_ID, dotOutcome);
    assert.ok(ball1 && ball2);

    let nextGeminiOutput: () => Promise<string> = async () =>
      "Over 0.1: Great boundary! Four runs added to India's total.";
    let geminiCalls = 0;

    const mockedGemini: CommentaryGenerationClient = {
      model: 'gemini-3.5-flash-lite',
      isConfigured: () => true,
      generateCommentary: async () => {
        geminiCalls += 1;
        return nextGeminiOutput();
      },
    };

    const repo = new PrismaBallCommentaryRepository();
    let socketHub!: SocketHub;
    const engine = new CommentaryEngineService({
      client: mockedGemini,
      repository: repo,
      enabled: true,
      language: 'english',
      policy: 'all',
      demoEnabled: true,
      maxConcurrency: 1,
      maxQueueSize: 10,
      maxPerMatch: 10,
      onCommentaryPersisted: (record) => {
        socketHub.broadcastAICommentary(record.matchId, record, 'DEMO_SIMULATOR');
      },
    });

    const app = createApp({ commentaryEngine: engine });
    const server = http.createServer(app);
    socketHub = new SocketHub(server, ['*']);

    await new Promise<void>((r) => server.listen(0, r));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind port');
    const httpBase = `http://127.0.0.1:${addr.port}`;
    const wsUrl = `ws://127.0.0.1:${addr.port}/ws?matchId=${MATCH_ID}&since=0`;

    const ioClient = io(httpBase, {
      path: '/socket.io',
      transports: ['websocket'],
      query: { matchId: MATCH_ID, since: '0' },
    });
    const rawWs = new WebSocket(wsUrl);

    const ioReceived: SequencedRealtimeEvent[] = [];
    const wsReceived: SequencedRealtimeEvent[] = [];

    ioClient.on('commentary:ai', (ev) => ioReceived.push(ev as SequencedRealtimeEvent));
    rawWs.addEventListener('message', (ev) => {
      const parsed = JSON.parse(String(ev.data)) as SequencedRealtimeEvent;
      if (parsed.type === 'commentary:ai') wsReceived.push(parsed);
    });

    try {
      await Promise.all([
        new Promise<void>((r) => ioClient.on('connect', () => r())),
        new Promise<void>((r) => rawWs.addEventListener('open', () => r(), { once: true })),
      ]);

      const event1 = normalizeDeliveryEvent({
        matchId: MATCH_ID,
        externalMatchId: null,
        inningsNumber: 1,
        overNumber: ball1.ball.overNumber,
        ballNumber: ball1.ball.ballInOver,
        providerDeliveryId: null,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        batter: null,
        bowler: null,
        batsmanRuns: 4,
        extraRuns: 0,
        extraType: null,
        isWicket: false,
        wicketType: null,
        isEndOfOver: false,
        eventTimestamp: new Date().toISOString(),
        sourceProvider: 'demo_simulator',
        seq: ball1.ball.seq,
      });

      // 1. Positive full-pipeline run
      const persisted = await engine.processEvent(event1);
      assert.ok(persisted);
      await new Promise((r) => setTimeout(r, 120));

      assert.equal(ioReceived.length, 1);
      assert.equal(wsReceived.length, 1);
      assert.equal(geminiCalls, 1);

      // 2. Duplicate delivery -> zero duplicate DB rows, zero duplicate broadcasts
      const duplicate = await engine.processEvent(event1);
      assert.equal(duplicate, null);
      assert.equal(geminiCalls, 1);
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(ioReceived.length, 1);
      assert.equal(wsReceived.length, 1);

      // 3. Historical API retrieval returns persisted record
      const histRes = await fetch(`${httpBase}/api/matches/${MATCH_ID}/commentary/ai`);
      assert.equal(histRes.status, 200);
      const histJson = (await histRes.json()) as {
        available: boolean;
        events: Array<{ text: string; eventType: string }>;
      };
      assert.equal(histJson.available, true);
      assert.equal(histJson.events.length, 1);
      assert.equal(histJson.events[0].eventType, 'FOUR');

      // 4. Negative paths on ball2 (0 runs, non-wicket, non-boundary, no player names)
      const event2 = normalizeDeliveryEvent({
        matchId: MATCH_ID,
        externalMatchId: null,
        inningsNumber: 1,
        overNumber: ball2.ball.overNumber,
        ballNumber: ball2.ball.ballInOver,
        providerDeliveryId: null,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        batter: null,
        bowler: null,
        batsmanRuns: 0,
        extraRuns: 0,
        extraType: null,
        isWicket: false,
        wicketType: null,
        isEndOfOver: false,
        eventTimestamp: new Date().toISOString(),
        sourceProvider: 'demo_simulator',
        seq: ball2.ball.seq,
      });

      const badOutputs = [
        'Mitchell Starc bowls a tight dot ball.',
        'Huge wicket! Clean bowled!',
        'Smashed for six into the stands!',
        'Brilliant boundary for four!',
        'That adds 3 runs to India.',
        'Over 9.5: Dot ball.',
        'Innings 2 starts with a dot ball.',
      ];

      for (const badText of badOutputs) {
        nextGeminiOutput = async () => badText;
        const rejected = await engine.processEvent(event2);
        assert.equal(rejected, null, `Expected rejection for: ${badText}`);
      }
      // Still zero broadcasts or persistence for ball2!
      assert.equal(ioReceived.length, 1);
      assert.equal(wsReceived.length, 1);
      assert.equal((await engine.listMatchCommentary(MATCH_ID)).length, 1);

      // 5. Stale fencing token cannot persist commentary
      await prisma.$transaction((tx) =>
        assertAndAdvanceFence(tx, { fenceKey: FENCE_KEY, epoch: 3, ownerId: 'active-leader' })
      );
      await assert.rejects(() =>
        repo.saveCommentary(
          {
            ...persisted,
            seq: ball2.ball.seq,
            eventKey: `stale:${MATCH_ID}`,
            text: 'Dot ball.',
          },
          { fencing: { fenceKey: FENCE_KEY, epoch: 2, ownerId: 'stale-leader' } }
        )
      );

      // 6. Gemini 429 triggers cooldown with zero endless retries
      const callsBefore429 = geminiCalls;
      nextGeminiOutput = async () => {
        throw new GeminiApiError('Quota exceeded', 429, 'quota_or_rate_limit', 60);
      };
      const hit429 = await engine.processEvent(event2);
      assert.equal(hit429, null);
      assert.equal(geminiCalls, callsBefore429 + 1);
      assert.ok(engine.getStatus().cooldownUntil);
      // Next attempt during cooldown does NOT invoke Gemini
      const skippedDuringCooldown = await engine.processEvent(event2);
      assert.equal(skippedDuringCooldown, null);
      assert.equal(geminiCalls, callsBefore429 + 1);
    } finally {
      ioClient.disconnect();
      rawWs.close();
      await engine.stop();
      await socketHub.close();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
