import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildResourceCacheKey,
  buildSnapshotKey,
  validateEnvelope,
  type CricketDataCacheStore,
} from '../modules/cricket-data/cricketData.cache';
import { CricketDataService } from '../modules/cricket-data/cricketData.service';
import type {
  LiveMatchesApiResponse,
  NormalizedMatchDetail,
} from '../modules/cricket-data/cricketData.types';
import type { CricketDataProvider } from '../modules/cricket-data/providers/cricketProvider.interface';

function makeDetail(externalId: string, venue: string): NormalizedMatchDetail {
  return {
    provider: 'sportscore',
    externalId,
    title: 'India vs Australia',
    teamA: { id: 'ind', name: 'India', code: 'IND', logoUrl: null },
    teamB: { id: 'aus', name: 'Australia', code: 'AUS', logoUrl: null },
    tournament: 'Test Series',
    format: 'T20',
    venue,
    status: 'LIVE',
    statusText: 'Live',
    currentInnings: 1,
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    score: 120,
    wickets: 2,
    overs: '14.0',
    runRate: '8.57',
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

describe('Phase 2B — Distributed Live-Data Cache & Single-Flight (unit)', () => {
  it('builds collision-free namespaced keys across providers and resource types', () => {
    assert.notEqual(buildSnapshotKey('sportscore'), buildSnapshotKey('sportmonks'));
    assert.notEqual(
      buildResourceCacheKey('sportscore', 'detail', '123'),
      buildResourceCacheKey('sportmonks', 'detail', '123')
    );
    assert.notEqual(
      buildResourceCacheKey('sportscore', 'detail', '123'),
      buildResourceCacheKey('sportscore', 'scorecard', '123')
    );
  });

  it('validateEnvelope rejects malformed payloads, provider mismatches, and flags expired entries stale', () => {
    const expired = JSON.stringify({
      version: 100,
      provider: 'sportscore',
      resourceType: 'live-matches',
      cachedAt: new Date(Date.now() - 20_000).toISOString(),
      freshUntil: new Date(Date.now() - 10_000).toISOString(),
      data: { matches: [] },
    });
    const parsedExpired = validateEnvelope(expired, 'sportscore', 'live-matches');
    assert.ok(parsedExpired);
    assert.equal(parsedExpired.isFresh, false);

    // Wrong provider rejected
    assert.equal(validateEnvelope(expired, 'sportmonks', 'live-matches'), null);
    // Corrupt JSON rejected
    assert.equal(validateEnvelope('{bad-json', 'sportscore', 'live-matches'), null);
  });

  it('coalesces 20 concurrent getMatchDetails calls on one instance into a single upstream request', async () => {
    let providerCalls = 0;
    const mockProvider: CricketDataProvider = {
      name: 'sportscore',
      isConfigured: () => true,
      fetchLiveMatches: async () => ({ data: [], rateLimitRemaining: null }),
      fetchMatchDetails: async (id) => {
        providerCalls++;
        await new Promise((r) => setTimeout(r, 40));
        return { data: makeDetail(id, 'MCG'), rateLimitRemaining: null };
      },
      fetchScorecard: async () => ({ data: null, rateLimitRemaining: null }),
      fetchCommentary: async () => ({ data: null, rateLimitRemaining: null }),
      fetchTeamsAndPlayers: async () => ({ data: [], rateLimitRemaining: null }),
    };

    const service = new CricketDataService({ provider: mockProvider, syncIntervalMs: 30_000 });
    const results = await Promise.all(
      Array.from({ length: 20 }, () => service.getMatchDetails('match-42'))
    );

    assert.equal(providerCalls, 1);
    assert.equal(results.length, 20);
    assert.equal(results[0].venue, 'MCG');
  });

  it('does not cache failed provider responses as successful results', async () => {
    let calls = 0;
    const cachedSets = new Map<string, unknown>();
    const cache: CricketDataCacheStore = {
      getSnapshot: async () => null,
      setSnapshot: async () => true,
      getResource: async () => null,
      setResource: async (provider, type, id, data) => {
        cachedSets.set(`${provider}:${type}:${id}`, data);
        return true;
      },
      tryAcquireFetchLock: async () => true,
      releaseFetchLock: async () => undefined,
    };

    const mockProvider: CricketDataProvider = {
      name: 'sportscore',
      isConfigured: () => true,
      fetchLiveMatches: async () => ({ data: [], rateLimitRemaining: null }),
      fetchMatchDetails: async () => {
        calls++;
        throw new Error('upstream timeout');
      },
      fetchScorecard: async () => ({ data: null, rateLimitRemaining: null }),
      fetchCommentary: async () => ({ data: null, rateLimitRemaining: null }),
      fetchTeamsAndPlayers: async () => ({ data: [], rateLimitRemaining: null }),
    };

    const service = new CricketDataService({
      provider: mockProvider,
      syncIntervalMs: 30_000,
      sharedCache: cache,
    });

    await assert.rejects(() => service.getMatchDetails('m-fail'));
    assert.equal(calls, 1);
    assert.equal(cachedSets.size, 0);
  });

  it('marks expired snapshot as stale on hydrateSnapshotFromCache and never mixes demo data', async () => {
    const expiredSnap: LiveMatchesApiResponse = {
      matchSource: 'LIVE_PROVIDER',
      source: 'provider',
      providerStatus: 'HEALTHY',
      demoFallbackActive: false,
      isStale: false,
      lastSuccessfulSyncAt: new Date(Date.now() - 120_000).toISOString(),
      errorMessage: null,
      matches: [],
    };

    const cache: CricketDataCacheStore = {
      getSnapshot: async () => ({
        envelope: {
          version: 500,
          provider: 'sportscore',
          resourceType: 'live-matches',
          cachedAt: new Date(Date.now() - 120_000).toISOString(),
          freshUntil: new Date(Date.now() - 60_000).toISOString(),
          data: expiredSnap,
        },
        isFresh: false,
      }),
      setSnapshot: async () => true,
      getResource: async () => null,
      setResource: async () => true,
      tryAcquireFetchLock: async () => true,
      releaseFetchLock: async () => undefined,
    };

    const service = new CricketDataService({
      provider: {
        name: 'sportscore',
        isConfigured: () => true,
      } as unknown as CricketDataProvider,
      syncIntervalMs: 30_000,
      sharedCache: cache,
    });

    const hydrated = await service.hydrateSnapshotFromCache();
    assert.equal(hydrated, true);
    assert.equal(service.getLiveMatchesResponse().isStale, true);
  });
});
