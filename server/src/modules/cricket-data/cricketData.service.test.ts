import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  mapSportmonksCommentary,
  mapSportmonksStatus,
  type SportmonksFixture,
} from './cricketData.mapper';
import { CricketDataService } from './cricketData.service';
import type {
  NormalizedCommentary,
  NormalizedLiveMatch,
  NormalizedMatchDetail,
  NormalizedPlayer,
  NormalizedScorecard,
  ProviderFetchResult,
} from './cricketData.types';
import type { CricketDataProvider } from './providers/cricketProvider.interface';
import { ProviderRequestError } from './providers/sportmonks.provider';

function makeLiveMatch(
  externalId: string,
  score = 100,
  wickets = 2,
  status: NormalizedLiveMatch['status'] = 'LIVE'
): NormalizedLiveMatch {
  return {
    provider: 'mock',
    externalId,
    title: `Team ${externalId}A vs Team ${externalId}B`,
    teamA: { id: `${externalId}-a`, name: `Team ${externalId}A`, code: 'TA', logoUrl: null },
    teamB: { id: `${externalId}-b`, name: `Team ${externalId}B`, code: 'TB', logoUrl: null },
    tournament: 'Test Series',
    format: 'T20I',
    venue: 'Test Ground',
    status,
    statusText: 'In progress',
    currentInnings: 1,
    battingTeam: `Team ${externalId}A`,
    bowlingTeam: `Team ${externalId}B`,
    score,
    wickets,
    overs: '12.3',
    runRate: '8.00',
    requiredRunRate: null,
    target: null,
    innings: [],
    startedAt: null,
    lastSyncedAt: new Date().toISOString(),
  };
}

class MockProvider implements CricketDataProvider {
  public readonly name = 'mock';
  public configured = true;
  public nextLiveMatches: () => Promise<ProviderFetchResult<NormalizedLiveMatch[]>> = async () => ({
    data: [],
    rateLimitRemaining: 1999,
  });

  public isConfigured(): boolean {
    return this.configured;
  }
  public async fetchLiveMatches(): Promise<ProviderFetchResult<NormalizedLiveMatch[]>> {
    return this.nextLiveMatches();
  }
  public async fetchMatchDetails(): Promise<ProviderFetchResult<NormalizedMatchDetail | null>> {
    return { data: null, rateLimitRemaining: 1998 };
  }
  public async fetchScorecard(): Promise<ProviderFetchResult<NormalizedScorecard | null>> {
    return { data: null, rateLimitRemaining: 1997 };
  }
  public async fetchCommentary(): Promise<ProviderFetchResult<NormalizedCommentary | null>> {
    return { data: null, rateLimitRemaining: 1996 };
  }
  public async fetchTeamsAndPlayers(): Promise<ProviderFetchResult<NormalizedPlayer[]>> {
    return { data: [], rateLimitRemaining: 1995 };
  }
}

describe('CricketDataService – real vs demo fallback logic', () => {
  it('displays all 5 live matches and pauses demo simulator when 5 matches are live', async () => {
    const provider = new MockProvider();
    let paused = 0;
    let resumed = 0;
    provider.nextLiveMatches = async () => ({
      data: ['1', '2', '3', '4', '5'].map((id) => makeLiveMatch(id)),
      rateLimitRemaining: 1950,
    });

    const service = new CricketDataService({
      provider,
      syncIntervalMs: 15000,
      demoHooks: {
        pause: () => {
          paused++;
        },
        resume: () => {
          resumed++;
        },
      },
    });

    await service.syncLiveMatches();
    const res = service.getLiveMatchesResponse();

    assert.equal(res.source, 'provider');
    assert.equal(res.matches.length, 5);
    assert.equal(res.demoFallbackActive, false);
    assert.equal(res.isStale, false);
    assert.equal(paused, 1);
    assert.equal(resumed, 0);
  });

  it('displays a single real match and hides demo fallback', async () => {
    const provider = new MockProvider();
    provider.nextLiveMatches = async () => ({
      data: [makeLiveMatch('42', 88, 1)],
      rateLimitRemaining: 1990,
    });

    const service = new CricketDataService({ provider, syncIntervalMs: 15000 });
    await service.syncLiveMatches();
    const res = service.getLiveMatchesResponse();

    assert.equal(res.matches.length, 1);
    assert.equal(res.matches[0].externalId, '42');
    assert.equal(res.demoFallbackActive, false);
  });

  it('activates demo fallback and resumes simulator when provider returns 0 live matches', async () => {
    const provider = new MockProvider();
    let resumed = 0;
    provider.nextLiveMatches = async () => ({ data: [], rateLimitRemaining: 1990 });

    const service = new CricketDataService({
      provider,
      syncIntervalMs: 15000,
      demoHooks: {
        pause: () => {},
        resume: () => {
          resumed++;
        },
      },
    });

    await service.syncLiveMatches();
    const res = service.getLiveMatchesResponse();

    assert.equal(res.source, 'demo_fallback');
    assert.equal(res.matches.length, 0);
    assert.equal(res.demoFallbackActive, true);
    assert.equal(resumed, 1);
  });

  it('returns explicit error state (NOT demo fallback) when provider fails with no prior cache', async () => {
    const provider = new MockProvider();
    provider.nextLiveMatches = async () => {
      throw new ProviderRequestError('Cricket data provider returned server error (503)', 503);
    };

    const service = new CricketDataService({ provider, syncIntervalMs: 15000 });
    await service.syncLiveMatches();
    const res = service.getLiveMatchesResponse();

    assert.equal(res.source, 'error');
    assert.equal(res.providerStatus, 'ERROR');
    assert.equal(res.demoFallbackActive, false);
    assert.equal(res.matches.length, 0);
    assert.ok(res.errorMessage?.includes('503'));
  });

  it('keeps stale real matches (NOT demo fallback) when provider fails after prior success', async () => {
    const provider = new MockProvider();
    provider.nextLiveMatches = async () => ({
      data: [makeLiveMatch('99', 154, 4)],
      rateLimitRemaining: 1800,
    });

    const service = new CricketDataService({ provider, syncIntervalMs: 15000 });
    await service.syncLiveMatches();

    provider.nextLiveMatches = async () => {
      throw new ProviderRequestError('Cricket data provider rate limit exceeded', 429, true);
    };
    await service.syncLiveMatches();

    const res = service.getLiveMatchesResponse();
    assert.equal(res.source, 'stale_provider');
    assert.equal(res.providerStatus, 'RATE_LIMITED');
    assert.equal(res.isStale, true);
    assert.equal(res.demoFallbackActive, false);
    assert.equal(res.matches.length, 1);
    assert.equal(res.matches[0].score, 154);
  });

  it('transitions from demo -> real match -> updated score -> completed (back to demo)', async () => {
    const provider = new MockProvider();
    const events: string[] = [];
    const service = new CricketDataService({
      provider,
      syncIntervalMs: 15000,
      demoHooks: {
        pause: () => {
          events.push('pause');
        },
        resume: () => {
          events.push('resume');
        },
      },
    });

    // 1. Zero live matches -> demo active
    provider.nextLiveMatches = async () => ({ data: [], rateLimitRemaining: 1990 });
    await service.syncLiveMatches();
    assert.equal(service.getLiveMatchesResponse().demoFallbackActive, true);

    // 2. Real match starts -> pauses demo
    provider.nextLiveMatches = async () => ({
      data: [makeLiveMatch('10', 12, 0, 'LIVE')],
      rateLimitRemaining: 1989,
    });
    await service.syncLiveMatches();
    assert.equal(service.getLiveMatchesResponse().demoFallbackActive, false);
    assert.equal(service.getLiveMatchesResponse().matches[0].score, 12);

    // 3. Score updates
    provider.nextLiveMatches = async () => ({
      data: [makeLiveMatch('10', 18, 0, 'LIVE')],
      rateLimitRemaining: 1988,
    });
    await service.syncLiveMatches();
    assert.equal(service.getLiveMatchesResponse().matches[0].score, 18);

    // 4. Match becomes COMPLETED -> removed from live listing, demo resumes
    provider.nextLiveMatches = async () => ({
      data: [makeLiveMatch('10', 180, 6, 'COMPLETED')],
      rateLimitRemaining: 1987,
    });
    await service.syncLiveMatches();
    assert.equal(service.getLiveMatchesResponse().matches.length, 0);
    assert.equal(service.getLiveMatchesResponse().demoFallbackActive, true);

    assert.deepEqual(events, ['resume', 'pause', 'pause', 'resume']);
  });
});

describe('Sportmonks mapper – status and commentary', () => {
  it('maps Sportmonks statuses accurately', () => {
    assert.equal(mapSportmonksStatus('1st Innings', true), 'LIVE');
    assert.equal(mapSportmonksStatus('Finished', false), 'COMPLETED');
    assert.equal(mapSportmonksStatus('Aban.', false), 'ABANDONED');
    assert.equal(mapSportmonksStatus('NS', false), 'UPCOMING');
  });

  it('preserves original provider commentary when present', () => {
    const fixture: SportmonksFixture = {
      id: 123,
      balls: [
        {
          id: 9001,
          scoreboard: 'S1',
          ball: 12.4,
          commentary: 'Driven through extra cover for four!',
          updated_at: '2026-12-26T12:00:00Z',
          score: { runs: 4, four: true, six: false, is_wicket: false },
        },
      ],
    };

    const result = mapSportmonksCommentary(fixture, '2026-12-26T12:00:05Z');
    assert.equal(result.available, true);
    assert.equal(result.message, null);
    assert.equal(result.events[0].commentary, 'Driven through extra cover for four!');
    assert.equal(result.events[0].commentarySource, 'provider');
    assert.equal(result.events[0].isFour, true);
  });

  it('reports unavailable message when provider has no commentary text', () => {
    const fixture: SportmonksFixture = {
      id: 124,
      balls: [],
    };

    const result = mapSportmonksCommentary(fixture, '2026-12-26T12:00:05Z');
    assert.equal(result.available, false);
    assert.equal(result.message, 'Ball-by-ball commentary is currently unavailable.');
  });
});
