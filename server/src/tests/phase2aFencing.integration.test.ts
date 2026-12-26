/**
 * Live PostgreSQL Transactional Fencing Integration Tests (Phase 2A).
 *
 * Verifies:
 * 1. Stale simulator leader write is rejected transactionally by PostgreSQL (no ball committed).
 * 2. Newer simulator leader write succeeds and advances the persisted epoch.
 * 3. Stale cricket-sync snapshot write is rejected transactionally without overwriting match data.
 * 4. Concurrent writes with older vs newer epochs never accept an older epoch after newer commits.
 * 5. Single-instance unfenced write remains compatible when fencing is omitted.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { MatchStatus, PrismaClient } from '@prisma/client';
import { recordBallForMatch } from '../modules/balls/ball.service';
import { CricketDataService } from '../modules/cricket-data/cricketData.service';
import type { NormalizedLiveMatch } from '../modules/cricket-data/cricketData.types';
import type { CricketDataProvider } from '../modules/cricket-data/providers/cricketProvider.interface';
import { InMemoryLeaderLeaseStore, LeaderElector } from '../simulator/leaderElection';
import { assertAndAdvanceFence, StaleLeaderError } from '../utils/fencing';

const TEST_MATCH_ID = 'phase2a-fence-test-match';
const SIM_FENCE_KEY = `krikbuzz:test:fence:sim:${Date.now()}`;
const SYNC_FENCE_KEY = `krikbuzz:test:fence:sync:${Date.now()}`;
const TEST_EXT_ID = `phase2a-ext-${Date.now()}`;

function makeProviderMatch(statusText: string): NormalizedLiveMatch {
  return {
    provider: 'sportscore',
    externalId: TEST_EXT_ID,
    title: 'Phase 2A Test Match',
    teamA: { id: 'ind', name: 'India', code: 'IND', logoUrl: null },
    teamB: { id: 'aus', name: 'Australia', code: 'AUS', logoUrl: null },
    tournament: 'Test Cup',
    format: 'T20',
    venue: 'MCG',
    status: 'LIVE',
    statusText,
    currentInnings: 1,
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    score: 100,
    wickets: 2,
    overs: '12.0',
    runRate: '8.33',
    requiredRunRate: null,
    target: null,
    innings: [],
    startedAt: new Date().toISOString(),
    lastSyncedAt: new Date().toISOString(),
  };
}

describe('Phase 2A — PostgreSQL Transactional Fencing Integration Tests', () => {
  const prisma = new PrismaClient();

  before(async () => {
    await prisma.$connect();
    await prisma.match.deleteMany({ where: { id: TEST_MATCH_ID } });
    await prisma.match.deleteMany({
      where: { provider: 'sportscore', externalId: TEST_EXT_ID },
    });
    await prisma.match.create({
      data: {
        id: TEST_MATCH_ID,
        title: 'Phase 2A Fencing Match',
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
      },
    });
  });

  after(async () => {
    await prisma.match.deleteMany({ where: { id: TEST_MATCH_ID } });
    await prisma.match.deleteMany({
      where: { provider: 'sportscore', externalId: TEST_EXT_ID },
    });
    await prisma.leaderFence.deleteMany({
      where: { fenceKey: { in: [SIM_FENCE_KEY, SYNC_FENCE_KEY] } },
    });
    await prisma.$disconnect();
  });

  it('rejects stale simulator epoch transactionally and accepts newer epoch', async () => {
    const dotOutcome = () => ({
      batsmanRuns: 0,
      extraRuns: 0,
      extraType: null,
      isWicket: false,
      wicketType: null,
      commentary: 'dot',
    });

    // Leader with epoch 5 writes first.
    const r5 = await recordBallForMatch(TEST_MATCH_ID, dotOutcome, {
      fencing: { fenceKey: SIM_FENCE_KEY, epoch: 5, ownerId: 'leader-B' },
    });
    assert.ok(r5);
    assert.equal(r5.ball.seq, 1);

    // Stale former leader with epoch 4 MUST be rejected and roll back completely.
    await assert.rejects(
      () =>
        recordBallForMatch(TEST_MATCH_ID, dotOutcome, {
          fencing: { fenceKey: SIM_FENCE_KEY, epoch: 4, ownerId: 'leader-A' },
        }),
      (err: unknown) => err instanceof StaleLeaderError
    );

    const ballCountAfterStale = await prisma.ball.count({ where: { matchId: TEST_MATCH_ID } });
    assert.equal(ballCountAfterStale, 1);

    // Same current epoch 5 continues cleanly.
    const r5Next = await recordBallForMatch(TEST_MATCH_ID, dotOutcome, {
      fencing: { fenceKey: SIM_FENCE_KEY, epoch: 5, ownerId: 'leader-B' },
    });
    assert.ok(r5Next);
    assert.equal(r5Next.ball.seq, 2);

    // Newer epoch 6 advances fence and blocks epoch 5.
    const r6 = await recordBallForMatch(TEST_MATCH_ID, dotOutcome, {
      fencing: { fenceKey: SIM_FENCE_KEY, epoch: 6, ownerId: 'leader-C' },
    });
    assert.ok(r6);
    assert.equal(r6.ball.seq, 3);

    await assert.rejects(
      () =>
        recordBallForMatch(TEST_MATCH_ID, dotOutcome, {
          fencing: { fenceKey: SIM_FENCE_KEY, epoch: 5, ownerId: 'leader-B' },
        }),
      (err: unknown) => err instanceof StaleLeaderError
    );

    const ballCountFinal = await prisma.ball.count({ where: { matchId: TEST_MATCH_ID } });
    assert.equal(ballCountFinal, 3);
  });

  it('rejects stale cricket-sync provider snapshot without overwriting newer data', async () => {
    const dummyProvider = {
      name: 'sportscore',
      isConfigured: () => true,
    } as unknown as CricketDataProvider;

    const service = new CricketDataService({
      provider: dummyProvider,
      syncIntervalMs: 30_000,
      persistToDatabase: true,
      requireFencing: true,
    });

    // Unfenced write must be refused when requireFencing=true.
    const unfencedOk = await service.persistMatchesSafely([makeProviderMatch('unfenced')]);
    assert.equal(unfencedOk, false);

    // Leader epoch 10 commits fresh status.
    const ok10 = await service.persistMatchesSafely([makeProviderMatch('Epoch 10 Live')], {
      fenceKey: SYNC_FENCE_KEY,
      epoch: 10,
      ownerId: 'sync-B',
    });
    assert.equal(ok10, true);

    // Stale former leader epoch 9 is rejected and cannot overwrite statusText.
    const ok9 = await service.persistMatchesSafely([makeProviderMatch('STALE Epoch 9')], {
      fenceKey: SYNC_FENCE_KEY,
      epoch: 9,
      ownerId: 'sync-A',
    });
    assert.equal(ok9, false);

    const persisted = await prisma.match.findUnique({
      where: { provider_externalId: { provider: 'sportscore', externalId: TEST_EXT_ID } },
    });
    assert.equal(persisted?.statusText, 'Epoch 10 Live');
  });

  it('remains compatible with single-instance unfenced simulator writes when fencing is omitted', async () => {
    const r = await recordBallForMatch(TEST_MATCH_ID, () => ({
      batsmanRuns: 1,
      extraRuns: 0,
      extraType: null,
      isWicket: false,
      wicketType: null,
      commentary: 'single',
    }));
    assert.ok(r);
    assert.equal(r.ball.seq, 4);
  });

  it('blocks old leader immediately after new leader activates fence (before first normal write)', async () => {
    const key = `${SIM_FENCE_KEY}:activate`;
    const store = new InMemoryLeaderLeaseStore();

    const activate = async (fencing: { fenceKey: string; epoch: number; ownerId: string }) => {
      await prisma.$transaction(async (tx) => {
        await assertAndAdvanceFence(tx, fencing);
      });
    };

    const electorA = new LeaderElector({
      store,
      leaseKey: key,
      ttlMs: 5000,
      ownerId: 'leader-A',
      activateFence: activate,
      onAcquire: () => undefined,
      onLose: () => undefined,
    });
    const electorB = new LeaderElector({
      store,
      leaseKey: key,
      ttlMs: 5000,
      ownerId: 'leader-B',
      activateFence: activate,
      onAcquire: () => undefined,
      onLose: () => undefined,
    });

    assert.equal(await electorA.tickOnce(), true);
    const staleContextA = electorA.getFencingContext()!;
    await electorA.stop();

    // B acquires epoch 2 and activates fence — WITHOUT writing any ball yet.
    assert.equal(await electorB.tickOnce(), true);
    assert.equal(electorB.epoch, 2);

    // Delayed write from A using epoch 1 MUST be rejected by PostgreSQL.
    const beforeCount = await prisma.ball.count({ where: { matchId: TEST_MATCH_ID } });
    await assert.rejects(
      () =>
        recordBallForMatch(
          TEST_MATCH_ID,
          () => ({
            batsmanRuns: 0,
            extraRuns: 0,
            extraType: null,
            isWicket: false,
            wicketType: null,
            commentary: 'stale',
          }),
          { fencing: staleContextA }
        ),
      (err: unknown) => err instanceof StaleLeaderError && err.reason === 'epoch_stale'
    );
    assert.equal(await prisma.ball.count({ where: { matchId: TEST_MATCH_ID } }), beforeCount);

    await electorB.stop();
    await prisma.leaderFence.deleteMany({ where: { fenceKey: key } });
  });

  it('rejects equal epoch with wrong ownerId and accepts equal epoch with matching ownerId', async () => {
    const key = `${SIM_FENCE_KEY}:owner`;

    // Advance to epoch 3 owned by "owner-legit".
    await prisma.$transaction((tx) =>
      assertAndAdvanceFence(tx, { fenceKey: key, epoch: 3, ownerId: 'owner-legit' })
    );

    // Same epoch with wrong ownerId MUST be rejected.
    await assert.rejects(
      () =>
        prisma.$transaction((tx) =>
          assertAndAdvanceFence(tx, { fenceKey: key, epoch: 3, ownerId: 'owner-impostor' })
        ),
      (err: unknown) => err instanceof StaleLeaderError && err.reason === 'owner_mismatch'
    );

    // Same epoch with exact matching ownerId MUST succeed.
    await prisma.$transaction((tx) =>
      assertAndAdvanceFence(tx, { fenceKey: key, epoch: 3, ownerId: 'owner-legit' })
    );

    await prisma.leaderFence.deleteMany({ where: { fenceKey: key } });
  });

  it('recovers safely when Redis epoch counter resets behind PostgreSQL persisted epoch', async () => {
    const key = `${SIM_FENCE_KEY}:reset`;

    // Simulate PostgreSQL already at epoch 5.
    await prisma.$transaction((tx) =>
      assertAndAdvanceFence(tx, { fenceKey: key, epoch: 5, ownerId: 'prev-leader' })
    );

    // Fresh store starts at epoch 0 (simulating Redis data loss/reset).
    const freshStore = new InMemoryLeaderLeaseStore();
    const elector = new LeaderElector({
      store: freshStore,
      leaseKey: key,
      ttlMs: 5000,
      ownerId: 'recovered-leader',
      activateFence: async (fencing) => {
        await prisma.$transaction(async (tx) => {
          await assertAndAdvanceFence(tx, fencing);
        });
      },
      onAcquire: () => undefined,
      onLose: () => undefined,
    });

    // First attempt gets epoch 1 from reset store -> rejected, fast-forwards to 5, releases lease, stays non-leader!
    assert.equal(await elector.tickOnce(), false);
    assert.equal(elector.leader, false);
    assert.equal(elector.epoch, null);

    // Second attempt allocates epoch 6 (> 5) -> succeeds and activates fence cleanly!
    assert.equal(await elector.tickOnce(), true);
    assert.equal(elector.epoch, 6);

    await elector.stop();
    await prisma.leaderFence.deleteMany({ where: { fenceKey: key } });
  });

  it('serializes delayed old transaction against new leader fence activation', async () => {
    const key = `${SIM_FENCE_KEY}:race`;
    await prisma.$transaction((tx) =>
      assertAndAdvanceFence(tx, { fenceKey: key, epoch: 1, ownerId: 'old-leader' })
    );

    // New leader acquires epoch 2 and activates fence first.
    await prisma.$transaction((tx) =>
      assertAndAdvanceFence(tx, { fenceKey: key, epoch: 2, ownerId: 'new-leader' })
    );

    // Concurrent mix: old epoch 1 and valid epoch 2.
    const results = await Promise.allSettled([
      prisma.$transaction((tx) =>
        assertAndAdvanceFence(tx, { fenceKey: key, epoch: 1, ownerId: 'old-leader' })
      ),
      prisma.$transaction((tx) =>
        assertAndAdvanceFence(tx, { fenceKey: key, epoch: 2, ownerId: 'new-leader' })
      ),
    ]);

    assert.equal(results[0].status, 'rejected');
    assert.equal(results[1].status, 'fulfilled');

    await prisma.leaderFence.deleteMany({ where: { fenceKey: key } });
  });
});
