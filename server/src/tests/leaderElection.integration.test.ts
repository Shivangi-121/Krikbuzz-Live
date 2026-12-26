/**
 * Real Redis Leader Election Integration Tests.
 *
 * Reads REDIS_URL from server/.env (no localhost fallback).
 * Fails clearly if REDIS_URL is missing or unreachable.
 *
 * Run with: npm run test:leader
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import {
  connectRedisBundle,
  sanitizeRedisError,
  type RedisConnectionBundle,
} from '../config/redis';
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

describe('Redis Leader Election Integration Tests', () => {
  let bundleA: RedisConnectionBundle | null = null;
  let bundleB: RedisConnectionBundle | null = null;
  const leaseKey = `krikbuzz:test:leader:${Date.now()}`;

  before(async () => {
    if (!REDIS_URL) {
      throw new Error(
        'REDIS_URL is missing in server/.env (no localhost fallback allowed).'
      );
    }
    try {
      bundleA = await connectRedisBundle(REDIS_URL, {
        label: 'LeaderTestA',
        maxRetries: 2,
        connectTimeoutMs: 10_000,
      });
      const ping = await bundleA.ping();
      if (!ping.ok) throw new Error('PING failed');
      bundleB = await connectRedisBundle(REDIS_URL, {
        label: 'LeaderTestB',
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
    await bundleA?.commandClient.del(`${leaseKey}:epoch`).catch(() => undefined);
    await bundleA?.commandClient.del(`${leaseKey}:expiry`).catch(() => undefined);
    await bundleA?.commandClient.del(`${leaseKey}:expiry:epoch`).catch(() => undefined);
    await bundleA?.close();
    await bundleB?.close();
  });

  it('elects exactly one leader with strictly increasing epochs across two real Redis instances', async () => {
    assert.ok(bundleA && bundleB);
    const storeA = new RedisLeaderLeaseStore(bundleA.commandClient);
    const storeB = new RedisLeaderLeaseStore(bundleB.commandClient);

    const electorA = new LeaderElector({
      store: storeA,
      leaseKey,
      ttlMs: 3000,
      ownerId: 'real-A',
      onAcquire: () => undefined,
      onLose: () => undefined,
    });
    const electorB = new LeaderElector({
      store: storeB,
      leaseKey,
      ttlMs: 3000,
      ownerId: 'real-B',
      onAcquire: () => undefined,
      onLose: () => undefined,
    });

    const [aWon, bWon] = await Promise.all([electorA.tickOnce(), electorB.tickOnce()]);
    assert.equal(aWon !== bWon, true);

    const loser = aWon ? electorB : electorA;
    const winner = aWon ? electorA : electorB;
    const firstEpoch = winner.epoch;
    assert.ok(firstEpoch !== null && firstEpoch >= 1);

    // Non-owner cannot renew or release the winner's lease.
    const loserStore = aWon ? storeB : storeA;
    assert.equal(await loserStore.renew(leaseKey, loser.id, 3000), false);
    assert.equal(await loserStore.release(leaseKey, loser.id), false);

    // Winner can renew and release cleanly on shutdown.
    const winnerStore = aWon ? storeA : storeB;
    assert.equal(await winnerStore.renew(leaseKey, winner.id, 3000), true);
    await winner.stop();

    // Standby acquires immediately after graceful release with a STRICTLY HIGHER epoch.
    assert.equal(await loser.tickOnce(), true);
    assert.ok(loser.epoch !== null && loser.epoch > firstEpoch);
    await loser.stop();
  });

  it('transfers leadership automatically after TTL expiry', async () => {
    assert.ok(bundleA && bundleB);
    const expiryKey = `${leaseKey}:expiry`;
    const storeA = new RedisLeaderLeaseStore(bundleA.commandClient);
    const storeB = new RedisLeaderLeaseStore(bundleB.commandClient);

    assert.equal(await storeA.tryAcquire(expiryKey, 'A', 600), true);
    assert.equal(await storeB.tryAcquire(expiryKey, 'B', 600), false);

    await new Promise((r) => setTimeout(r, 750));

    assert.equal(await storeB.tryAcquire(expiryKey, 'B', 2000), true);
    assert.equal(await storeA.renew(expiryKey, 'A', 2000), false);
    await storeB.release(expiryKey, 'B');
  });
});
