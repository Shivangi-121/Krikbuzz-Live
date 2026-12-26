/**
 * Real Redis Integration Tests for CricketDataService leader election.
 *
 * Uses the existing REDIS_URL from server/.env (no localhost fallback).
 * Lease key mirrors production: `krikbuzz:leader:cricket-data-sync` (with test suffix).
 *
 * Run with: npm run test:sync-leader
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import {
  connectRedisBundle,
  sanitizeRedisError,
  type RedisConnectionBundle,
} from '../config/redis';
import { CricketDataScheduler } from '../modules/cricket-data/cricketData.scheduler';
import type { CricketDataService } from '../modules/cricket-data/cricketData.service';
import {
  LeaderElector,
  RedisLeaderLeaseStore,
} from '../simulator/leaderElection';

dotenv.config();

const REDIS_URL = process.env.REDIS_URL?.trim();

function redactEndpoint(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return '[invalid REDIS_URL]';
  }
}

describe('CricketDataService Redis Leader Election (Integration)', () => {
  let bundleA: RedisConnectionBundle | null = null;
  let bundleB: RedisConnectionBundle | null = null;
  const leaseKey = `krikbuzz:leader:cricket-data-sync:test:${Date.now()}`;

  before(async () => {
    if (!REDIS_URL) {
      throw new Error('REDIS_URL is missing in server/.env (no localhost fallback allowed).');
    }
    try {
      bundleA = await connectRedisBundle(REDIS_URL, {
        label: 'SyncLeaderTestA',
        maxRetries: 2,
        connectTimeoutMs: 10_000,
      });
      const ping = await bundleA.ping();
      if (!ping.ok) throw new Error('PING failed');
      bundleB = await connectRedisBundle(REDIS_URL, {
        label: 'SyncLeaderTestB',
        maxRetries: 2,
        connectTimeoutMs: 10_000,
      });
    } catch (error) {
      await bundleA?.close();
      await bundleB?.close();
      bundleA = null;
      bundleB = null;
      throw new Error(
        `Failed to connect to configured Redis (${redactEndpoint(REDIS_URL)}): ${sanitizeRedisError(error)}`
      );
    }
  });

  after(async () => {
    await bundleA?.commandClient.del(leaseKey).catch(() => undefined);
    await bundleA?.commandClient.del(`${leaseKey}:expiry`).catch(() => undefined);
    await bundleA?.close();
    await bundleB?.close();
  });

  it('allows only one of two instances to poll the provider and hands off cleanly on shutdown', async () => {
    assert.ok(bundleA && bundleB);

    let pollsA = 0;
    let pollsB = 0;

    const schedulerA = new CricketDataScheduler(
      { syncLiveMatches: async () => { pollsA++; } } as unknown as CricketDataService,
      5000
    );
    const schedulerB = new CricketDataScheduler(
      { syncLiveMatches: async () => { pollsB++; } } as unknown as CricketDataService,
      5000
    );

    const storeA = new RedisLeaderLeaseStore(bundleA.commandClient);
    const storeB = new RedisLeaderLeaseStore(bundleB.commandClient);

    const electorA = new LeaderElector({
      store: storeA,
      leaseKey,
      ttlMs: 3000,
      ownerId: 'sync-real-A',
      onAcquire: () => schedulerA.start(),
      onLose: () => schedulerA.stop(),
    });
    const electorB = new LeaderElector({
      store: storeB,
      leaseKey,
      ttlMs: 3000,
      ownerId: 'sync-real-B',
      onAcquire: () => schedulerB.start(),
      onLose: () => schedulerB.stop(),
    });

    const [aWon, bWon] = await Promise.all([electorA.tickOnce(), electorB.tickOnce()]);
    assert.equal(aWon !== bWon, true);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(pollsA + pollsB, 1);

    const winner = aWon ? electorA : electorB;
    const loser = aWon ? electorB : electorA;
    await winner.stop();

    assert.equal(await loser.tickOnce(), true);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(pollsA + pollsB, 2);
    await loser.stop();
  });

  it('transfers cricket-sync leadership automatically after TTL expiry', async () => {
    assert.ok(bundleA && bundleB);
    const expiryKey = `${leaseKey}:expiry`;
    const storeA = new RedisLeaderLeaseStore(bundleA.commandClient);
    const storeB = new RedisLeaderLeaseStore(bundleB.commandClient);

    assert.equal(await storeA.tryAcquire(expiryKey, 'sync-A', 600), true);
    assert.equal(await storeB.tryAcquire(expiryKey, 'sync-B', 600), false);

    await new Promise((r) => setTimeout(r, 750));

    assert.equal(await storeB.tryAcquire(expiryKey, 'sync-B', 2000), true);
    assert.equal(await storeA.renew(expiryKey, 'sync-A', 2000), false);
    await storeB.release(expiryKey, 'sync-B');
  });
});
