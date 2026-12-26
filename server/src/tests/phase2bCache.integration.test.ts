/**
 * Real Upstash TLS Redis Integration Tests for Phase 2B:
 * Shared live-match snapshots, monotonic version ordering, cold-start hydration,
 * cross-instance resource caching, and provider namespace isolation.
 *
 * Run with: npm run test:cache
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
  buildResourceCacheKey,
  buildSnapshotKey,
  RedisCricketDataCacheStore,
} from '../modules/cricket-data/cricketData.cache';
import { CricketDataService } from '../modules/cricket-data/cricketData.service';
import type {
  LiveMatchesApiResponse,
  NormalizedMatchDetail,
} from '../modules/cricket-data/cricketData.types';
import type { CricketDataProvider } from '../modules/cricket-data/providers/cricketProvider.interface';

dotenv.config();

const REDIS_URL = process.env.REDIS_URL?.trim();
const TEST_PROVIDER = `phase2b-test-${Date.now()}`;
const OTHER_PROVIDER = `phase2b-other-${Date.now()}`;

function makeSnapshot(statusText: string): LiveMatchesApiResponse {
  return {
    matchSource: 'LIVE_PROVIDER',
    source: 'provider',
    providerStatus: 'HEALTHY',
    demoFallbackActive: false,
    isStale: false,
    lastSuccessfulSyncAt: new Date().toISOString(),
    errorMessage: null,
    matches: [
      {
        provider: 'sportscore',
        externalId: 'p2b-match',
        title: 'India vs England',
        teamA: { id: 'ind', name: 'India', code: 'IND', logoUrl: null },
        teamB: { id: 'eng', name: 'England', code: 'ENG', logoUrl: null },
        tournament: 'T20 Series',
        format: 'T20',
        venue: 'Wankhede',
        status: 'LIVE',
        statusText,
        currentInnings: 1,
        battingTeam: 'India',
        bowlingTeam: 'England',
        score: 145,
        wickets: 3,
        overs: '16.0',
        runRate: '9.06',
        requiredRunRate: null,
        target: null,
        innings: [],
        startedAt: new Date().toISOString(),
        lastSyncedAt: new Date().toISOString(),
      },
    ],
  };
}

function makeDetail(venue: string): NormalizedMatchDetail {
  return {
    provider: 'sportscore',
    externalId: 'shared-m1',
    title: 'Shared Detail Match',
    teamA: { id: 'ind', name: 'India', code: 'IND', logoUrl: null },
    teamB: { id: 'eng', name: 'England', code: 'ENG', logoUrl: null },
    tournament: 'T20',
    format: 'T20',
    venue,
    status: 'LIVE',
    statusText: 'Live',
    currentInnings: 1,
    battingTeam: 'India',
    bowlingTeam: 'England',
    score: 88,
    wickets: 1,
    overs: '10.0',
    runRate: '8.80',
    requiredRunRate: null,
    target: null,
    innings: [],
    startedAt: new Date().toISOString(),
    lastSyncedAt: new Date().toISOString(),
    note: null,
    tossWon: null,
    elected: null,
    players: [],
  };
}

describe('Phase 2B — Real Redis Distributed Cache & Snapshot Integration Tests', () => {
  let bundleA: RedisConnectionBundle | null = null;
  let bundleB: RedisConnectionBundle | null = null;

  before(async () => {
    if (!REDIS_URL) {
      throw new Error('REDIS_URL is missing in server/.env (no localhost fallback allowed).');
    }
    try {
      bundleA = await connectRedisBundle(REDIS_URL, {
        label: 'CacheTestA',
        maxRetries: 2,
        connectTimeoutMs: 10_000,
      });
      const ping = await bundleA.ping();
      if (!ping.ok) throw new Error('PING failed');
      bundleB = await connectRedisBundle(REDIS_URL, {
        label: 'CacheTestB',
        maxRetries: 2,
        connectTimeoutMs: 10_000,
      });
    } catch (error) {
      await bundleA?.close();
      await bundleB?.close();
      bundleA = null;
      bundleB = null;
      throw new Error(`Redis connection failed: ${sanitizeRedisError(error)}`);
    }
  });

  after(async () => {
    if (bundleA) {
      await bundleA.commandClient
        .del([
          buildSnapshotKey(TEST_PROVIDER),
          buildSnapshotKey(OTHER_PROVIDER),
          buildResourceCacheKey(TEST_PROVIDER, 'detail', 'shared-m1'),
          buildResourceCacheKey(OTHER_PROVIDER, 'detail', 'shared-m1'),
        ])
        .catch(() => undefined);
    }
    await bundleA?.close();
    await bundleB?.close();
  });

  it('publishes snapshot from leader, rejects older version overwrite, and hydrates cold non-leader', async () => {
    assert.ok(bundleA && bundleB);
    const cacheA = new RedisCricketDataCacheStore(bundleA.commandClient);
    const cacheB = new RedisCricketDataCacheStore(bundleB.commandClient);

    // Leader writes newer version 200.
    assert.equal(await cacheA.setSnapshot(TEST_PROVIDER, makeSnapshot('Version 200'), 200, 30_000), true);

    // Older version 150 MUST be rejected atomically by Lua script.
    assert.equal(await cacheA.setSnapshot(TEST_PROVIDER, makeSnapshot('STALE 150'), 150, 30_000), false);

    // Cold non-leader hydrates immediately and sees Version 200.
    const coldServiceB = new CricketDataService({
      provider: {
        name: TEST_PROVIDER,
        isConfigured: () => true,
      } as unknown as CricketDataProvider,
      syncIntervalMs: 30_000,
      sharedCache: cacheB,
    });

    const hydrated = await coldServiceB.hydrateSnapshotFromCache();
    assert.equal(hydrated, true);
    const resp = coldServiceB.getLiveMatchesResponse();
    assert.equal(resp.matchSource, 'LIVE_PROVIDER');
    assert.equal(resp.matches[0].statusText, 'Version 200');
  });

  it('shares cached match details across two instances and isolates provider namespaces', async () => {
    assert.ok(bundleA && bundleB);
    const cacheA = new RedisCricketDataCacheStore(bundleA.commandClient);
    const cacheB = new RedisCricketDataCacheStore(bundleB.commandClient);

    let callsA = 0;
    let callsB = 0;

    const serviceA = new CricketDataService({
      provider: {
        name: TEST_PROVIDER,
        isConfigured: () => true,
        fetchMatchDetails: async () => {
          callsA++;
          return { data: makeDetail('Eden Gardens'), rateLimitRemaining: null };
        },
      } as unknown as CricketDataProvider,
      syncIntervalMs: 30_000,
      sharedCache: cacheA,
      detailCacheTtlMs: 30_000,
    });

    const serviceB = new CricketDataService({
      provider: {
        name: TEST_PROVIDER,
        isConfigured: () => true,
        fetchMatchDetails: async () => {
          callsB++;
          return { data: makeDetail('SHOULD_NOT_CALL'), rateLimitRemaining: null };
        },
      } as unknown as CricketDataProvider,
      syncIntervalMs: 30_000,
      sharedCache: cacheB,
      detailCacheTtlMs: 30_000,
    });

    const fromA = await serviceA.getMatchDetails('shared-m1');
    const fromB = await serviceB.getMatchDetails('shared-m1');

    assert.equal(callsA, 1);
    assert.equal(callsB, 0);
    assert.equal(fromA.venue, 'Eden Gardens');
    assert.equal(fromB.venue, 'Eden Gardens');

    // Different provider namespace with identical matchId must NOT collide.
    const otherRead = await cacheB.getResource<NormalizedMatchDetail>(
      OTHER_PROVIDER,
      'detail',
      'shared-m1'
    );
    assert.equal(otherRead, null);
  });
});
