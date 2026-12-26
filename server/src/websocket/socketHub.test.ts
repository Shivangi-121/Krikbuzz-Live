import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CricketDataService } from '../modules/cricket-data/cricketData.service';
import type {
  NormalizedLiveMatch,
  ProviderFetchResult,
} from '../modules/cricket-data/cricketData.types';
import type { CricketDataProvider } from '../modules/cricket-data/providers/cricketProvider.interface';
import { RealtimeEventBuffer } from './socketHub';

function makeRealLiveMatch(id: string): NormalizedLiveMatch {
  return {
    provider: 'sportscore',
    externalId: id,
    title: 'Australia vs New Zealand',
    teamA: { id: 'aus', name: 'Australia', code: 'AUS', logoUrl: null },
    teamB: { id: 'nz', name: 'New Zealand', code: 'NZ', logoUrl: null },
    tournament: 'Test Series',
    format: 'TEST',
    venue: 'MCG, Melbourne',
    status: 'LIVE',
    statusText: 'End of day',
    currentInnings: 1,
    battingTeam: 'Australia',
    bowlingTeam: 'New Zealand',
    score: 81,
    wickets: 3,
    overs: '29',
    runRate: '2.79',
    requiredRunRate: null,
    target: null,
    innings: [],
    startedAt: '2026-12-25T23:30:00Z',
    lastSyncedAt: new Date().toISOString(),
  };
}

describe('RealtimeEventBuffer – sequence & replay', () => {
  it('assigns strictly increasing sequence numbers and replays missed events in order', () => {
    const buffer = new RealtimeEventBuffer();
    const e1 = buffer.append('cricket:live_matches', 'LIVE_PROVIDER', { count: 1 });
    const e2 = buffer.append('cricket:live_matches', 'LIVE_PROVIDER', { count: 2 });
    const e3 = buffer.append('match:ball', 'DEMO_SIMULATOR', { run: 6 }, 'demo');

    assert.equal(e1.seq, 1);
    assert.equal(e2.seq, 2);
    assert.equal(e3.seq, 3);

    const missed = buffer.replaySince(1);
    assert.deepEqual(
      missed.map((e) => e.seq),
      [2, 3]
    );
    assert.equal(missed[0].matchSource, 'LIVE_PROVIDER');
    assert.equal(missed[1].matchSource, 'DEMO_SIMULATOR');
  });

  it('returns empty array when client is already caught up', () => {
    const buffer = new RealtimeEventBuffer();
    buffer.append('cricket:live_matches', 'LIVE_PROVIDER', {});
    buffer.append('cricket:live_matches', 'LIVE_PROVIDER', {});
    assert.deepEqual(buffer.replaySince(2), []);
  });
});

describe('Live-first matchSource enforcement', () => {
  it('tags real live matches as LIVE_PROVIDER and keeps live-first even without commentary', async () => {
    let pushedCount = 0;
    const mockProvider: CricketDataProvider = {
      name: 'sportscore',
      isConfigured: () => true,
      fetchLiveMatches: async (): Promise<ProviderFetchResult<NormalizedLiveMatch[]>> => ({
        data: [makeRealLiveMatch('aus-nz')],
        rateLimitRemaining: null,
      }),
      fetchMatchDetails: async () => ({ data: null, rateLimitRemaining: null }),
      fetchScorecard: async () => ({ data: null, rateLimitRemaining: null }),
      fetchCommentary: async () => ({
        data: {
          provider: 'sportscore',
          externalId: 'aus-nz',
          available: false,
          message: 'Ball-by-ball commentary is currently unavailable.',
          events: [],
          lastSyncedAt: new Date().toISOString(),
        },
        rateLimitRemaining: null,
      }),
      fetchTeamsAndPlayers: async () => ({ data: [], rateLimitRemaining: null }),
    };

    const service = new CricketDataService({
      provider: mockProvider,
      syncIntervalMs: 30_000,
      onLiveMatchesUpdated: (payload) => {
        pushedCount++;
        assert.equal(payload.matchSource, 'LIVE_PROVIDER');
        assert.equal(payload.demoFallbackActive, false);
      },
    });

    await service.syncLiveMatches();
    const res = service.getLiveMatchesResponse();
    assert.equal(pushedCount, 1);
    assert.equal(res.matchSource, 'LIVE_PROVIDER');
    assert.equal(res.matches.length, 1);
    assert.equal(res.demoFallbackActive, false);
  });

  it('switches cleanly from DEMO_SIMULATOR to LIVE_PROVIDER when a real match goes live', async () => {
    let matches: NormalizedLiveMatch[] = [];
    const mockProvider: CricketDataProvider = {
      name: 'sportscore',
      isConfigured: () => true,
      fetchLiveMatches: async () => ({ data: matches, rateLimitRemaining: null }),
      fetchMatchDetails: async () => ({ data: null, rateLimitRemaining: null }),
      fetchScorecard: async () => ({ data: null, rateLimitRemaining: null }),
      fetchCommentary: async () => ({ data: null, rateLimitRemaining: null }),
      fetchTeamsAndPlayers: async () => ({ data: [], rateLimitRemaining: null }),
    };

    const service = new CricketDataService({ provider: mockProvider, syncIntervalMs: 30_000 });

    // No live matches -> DEMO_SIMULATOR
    await service.syncLiveMatches();
    assert.equal(service.getLiveMatchesResponse().matchSource, 'DEMO_SIMULATOR');
    assert.equal(service.getLiveMatchesResponse().demoFallbackActive, true);

    // Real match returns -> LIVE_PROVIDER immediately
    matches = [makeRealLiveMatch('aus-nz')];
    await service.syncLiveMatches();
    assert.equal(service.getLiveMatchesResponse().matchSource, 'LIVE_PROVIDER');
    assert.equal(service.getLiveMatchesResponse().demoFallbackActive, false);
    assert.equal(service.getLiveMatchesResponse().matches.length, 1);
  });
});
