import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { NormalizedMatchDetail } from '../cricket-data/cricketData.types';
import { InMemoryEnrichmentCacheStore } from './enrichmentCache.store';
import { parseRetryAfterMs, RateLimitExceededError } from './playerEnrichment.errors';
import { validatePlayerImageUrl } from './playerImage.service';
import { PlayerResearchService } from './playerResearch.service';
import { verifyCaptainResearch } from './playerVerification.service';
import type { WebResearchClient } from './researchClient.interface';

function makeMatch(id = 'australia-vs-new-zealand', teamA = 'Australia', teamB = 'New Zealand'): NormalizedMatchDetail {
  return {
    provider: 'sportscore',
    externalId: id,
    title: `${teamA} vs ${teamB}`,
    teamA: { id: teamA.toLowerCase().replace(/\s+/g, '-'), name: teamA, code: 'TA', logoUrl: null },
    teamB: { id: teamB.toLowerCase().replace(/\s+/g, '-'), name: teamB, code: 'TB', logoUrl: null },
    tournament: 'Test Series',
    format: 'TEST',
    venue: 'MCG, Melbourne',
    status: 'LIVE',
    statusText: 'End of day',
    currentInnings: 1,
    battingTeam: teamA,
    bowlingTeam: teamB,
    score: 81,
    wickets: 3,
    overs: '29',
    runRate: '2.79',
    requiredRunRate: null,
    target: null,
    innings: [],
    startedAt: '2026-12-25T23:30:00Z',
    lastSyncedAt: new Date().toISOString(),
    players: [],
  };
}

describe('parseRetryAfterMs', () => {
  it('parses HTTP Retry-After seconds header', () => {
    assert.equal(parseRetryAfterMs('120', ''), 120_000);
  });

  it('parses Groq compound duration text', () => {
    assert.equal(
      parseRetryAfterMs(null, 'Rate limit reached. Please try again in 14m4.992s.'),
      844_992
    );
    assert.equal(parseRetryAfterMs(null, 'Please try again in 30s.'), 30_000);
  });
});

describe('validatePlayerImageUrl', () => {
  it('rejects missing, non-HTTPS, thumbnail, and HTML page URLs', async () => {
    assert.equal((await validatePlayerImageUrl(null)).valid, false);
    assert.equal((await validatePlayerImageUrl('http://example.com/p.jpg')).valid, false);
    assert.equal(
      (await validatePlayerImageUrl('https://encrypted-tbn0.gstatic.com/images?q=tbn:123')).valid,
      false
    );
    assert.equal(
      (await validatePlayerImageUrl('https://www.espncricinfo.com/cricketers/pat-cummins.html'))
        .valid,
      false
    );
  });

  it('accepts direct HTTPS image URL when remote verification is disabled', async () => {
    const res = await validatePlayerImageUrl(
      'https://cdn.sportmonks.com/images/cricket/players/29/2813.png',
      { verifyRemote: false }
    );
    assert.equal(res.valid, true);
  });
});

describe('verifyCaptainResearch', () => {
  it('marks VERIFIED with 2+ independent reliable sources', () => {
    const res = verifyCaptainResearch(
      {
        fullName: 'Pat Cummins',
        designation: 'PERMANENT',
        playingRole: 'Bowler',
        battingStyle: 'Right-hand bat',
        bowlingStyle: 'Right-arm fast',
        profileSummary: null,
        profileSourceUrl: 'https://www.cricket.com.au/players/pat-cummins',
        imageUrl: null,
        imageSourceUrl: null,
        evidenceSummary: null,
        sources: [
          { title: 'Cricket Australia', url: 'https://www.cricket.com.au/players/pat-cummins' },
          { title: 'ICC', url: 'https://www.icc-cricket.com/rankings/pat-cummins' },
        ],
      },
      null
    );
    assert.equal(res.status, 'VERIFIED');
  });

  it('marks PARTIAL with 1 reliable source and UNAVAILABLE when name is missing', () => {
    const partial = verifyCaptainResearch(
      {
        fullName: 'Laura Wolvaardt',
        designation: 'PERMANENT',
        playingRole: 'Batter',
        battingStyle: null,
        bowlingStyle: null,
        profileSummary: null,
        profileSourceUrl: null,
        imageUrl: null,
        imageSourceUrl: null,
        evidenceSummary: null,
        sources: [{ title: 'CSA', url: 'https://cricket.co.za/players/laura-wolvaardt' }],
      },
      null
    );
    assert.equal(partial.status, 'PARTIAL');

    const unavailable = verifyCaptainResearch(
      {
        fullName: null,
        designation: 'UNKNOWN',
        playingRole: null,
        battingStyle: null,
        bowlingStyle: null,
        profileSummary: null,
        profileSourceUrl: null,
        imageUrl: null,
        imageSourceUrl: null,
        evidenceSummary: null,
        sources: [],
      },
      null
    );
    assert.equal(unavailable.status, 'UNAVAILABLE');
  });
});

describe('PlayerResearchService – sequential queue, cooldown & cache integrity', () => {
  it('processes research strictly sequentially (never overlaps concurrently)', async () => {
    let active = 0;
    let maxConcurrent = 0;
    let calls = 0;

    const mockClient: WebResearchClient = {
      name: 'groq_browser_search',
      model: 'openai/gpt-oss-20b',
      isConfigured: () => true,
      runGroundedResearch: async () => {
        active++;
        maxConcurrent = Math.max(maxConcurrent, active);
        calls++;
        await new Promise((r) => setTimeout(r, 15));
        active--;
        return {
          text: JSON.stringify({
            fullName: `Captain ${calls}`,
            designation: 'PERMANENT',
            imageUrl: null,
          }),
          citations: [
            { title: 'Cricket AU', url: 'https://www.cricket.com.au/test' },
            { title: 'ICC', url: 'https://www.icc-cricket.com/test' },
          ],
          searchQueries: [],
          model: 'openai/gpt-oss-20b',
        };
      },
    };

    const svc = new PlayerResearchService({
      researchClient: mockClient,
      cacheTtlMs: 60_000,
      requestDelayMs: 0,
      verifyRemoteImages: false,
    });

    await Promise.all([
      svc.enrichTeamCaptains(makeMatch('m1', 'Australia', 'New Zealand')),
      svc.enrichTeamCaptains(makeMatch('m2', 'South Africa', 'England')),
    ]);

    assert.equal(calls, 4);
    assert.equal(maxConcurrent, 1); // Strictly sequential!
  });

  it('STOPS processing queue immediately on HTTP 429 and enforces global cooldown', async () => {
    let calls = 0;
    let now = 1_000_000;

    const mockClient: WebResearchClient = {
      name: 'groq_browser_search',
      model: 'openai/gpt-oss-20b',
      isConfigured: () => true,
      runGroundedResearch: async () => {
        calls++;
        throw new RateLimitExceededError('Groq rate limit exceeded', 300_000);
      },
    };

    const svc = new PlayerResearchService({
      researchClient: mockClient,
      cacheTtlMs: 60_000,
      requestDelayMs: 0,
      cooldownBaseMs: 60_000,
      verifyRemoteImages: false,
      nowFn: () => now,
    });

    const first = await svc.enrichTeamCaptains(makeMatch('m1', 'Australia', 'New Zealand'));
    // Must stop after the FIRST 429 — NOT call for New Zealand!
    assert.equal(calls, 1);
    assert.equal(first.teams[0].verificationStatus, 'UNAVAILABLE');
    assert.ok(first.teams[1].confidenceReasons.includes('queue_stopped_rate_limit'));
    assert.equal(svc.getQueueStatus().inCooldown, true);

    // Calling again during cooldown must NOT hit the LLM!
    const second = await svc.enrichTeamCaptains(makeMatch('m2', 'South Africa', 'England'));
    assert.equal(calls, 1);
    assert.ok(second.teams[0].confidenceReasons.includes('global_cooldown_active'));
  });

  it('never re-researches already VERIFIED captains even after cache TTL expires', async () => {
    let now = 1_000_000;
    let calls = 0;
    const store = new InMemoryEnrichmentCacheStore();

    const mockClient: WebResearchClient = {
      name: 'groq_browser_search',
      model: 'openai/gpt-oss-20b',
      isConfigured: () => true,
      runGroundedResearch: async () => {
        calls++;
        return {
          text: JSON.stringify({
            fullName: calls === 1 ? 'Pat Cummins' : 'Mitchell Santner',
            designation: 'PERMANENT',
            imageUrl: null,
          }),
          citations: [
            { title: 'Cricket AU', url: 'https://www.cricket.com.au/p' },
            { title: 'ICC', url: 'https://www.icc-cricket.com/p' },
          ],
          searchQueries: [],
          model: 'openai/gpt-oss-20b',
        };
      },
    };

    const svc = new PlayerResearchService({
      researchClient: mockClient,
      cacheStore: store,
      cacheTtlMs: 1000,
      requestDelayMs: 0,
      verifyRemoteImages: false,
      nowFn: () => now,
    });

    await svc.enrichTeamCaptains(makeMatch());
    assert.equal(calls, 2);

    // Advance clock past TTL
    now += 10_000;
    const cachedRes = await svc.enrichTeamCaptains(makeMatch());
    assert.equal(calls, 2); // ZERO extra calls because both captains are already VERIFIED!
    assert.equal(cachedRes.cached, true);
    assert.equal(cachedRes.teams[0].captain?.name, 'Pat Cummins');
  });

  it('never replaces an existing VERIFIED captain with UNVERIFIED or UNAVAILABLE output', async () => {
    let mode: 'verified' | 'fail' = 'verified';
    const store = new InMemoryEnrichmentCacheStore();

    const mockClient: WebResearchClient = {
      name: 'groq_browser_search',
      model: 'openai/gpt-oss-20b',
      isConfigured: () => true,
      runGroundedResearch: async () => {
        if (mode === 'fail') {
          return {
            text: JSON.stringify({ fullName: null, designation: 'UNKNOWN' }),
            citations: [],
            searchQueries: [],
            model: 'openai/gpt-oss-20b',
          };
        }
        return {
          text: JSON.stringify({
            fullName: 'Laura Wolvaardt',
            designation: 'PERMANENT',
            imageUrl: null,
          }),
          citations: [
            { title: 'CSA', url: 'https://cricket.co.za/laura' },
            { title: 'ICC', url: 'https://www.icc-cricket.com/laura' },
          ],
          searchQueries: [],
          model: 'openai/gpt-oss-20b',
        };
      },
    };

    const svc = new PlayerResearchService({
      researchClient: mockClient,
      cacheStore: store,
      cacheTtlMs: 60_000,
      requestDelayMs: 0,
      verifyRemoteImages: false,
    });

    const initial = await svc.enrichTeamCaptains(
      makeMatch('sa-w-ind-w', 'South Africa Women', 'India Women')
    );
    assert.equal(initial.teams[0].captain?.name, 'Laura Wolvaardt');
    assert.equal(initial.teams[0].verificationStatus, 'VERIFIED');

    // Force refresh returning UNAVAILABLE must NOT wipe the verified captain!
    mode = 'fail';
    const afterForce = await svc.enrichTeamCaptains(
      makeMatch('sa-w-ind-w', 'South Africa Women', 'India Women'),
      { forceRefresh: true }
    );
    assert.equal(afterForce.teams[0].captain?.name, 'Laura Wolvaardt');
    assert.equal(afterForce.teams[0].verificationStatus, 'VERIFIED');
  });

  it('handles unconfigured research client gracefully without crashing', async () => {
    const mockClient: WebResearchClient = {
      name: 'groq_browser_search',
      model: 'openai/gpt-oss-20b',
      isConfigured: () => false,
      runGroundedResearch: async () => {
        throw new Error('should not be called');
      },
    };

    const svc = new PlayerResearchService({
      researchClient: mockClient,
      cacheTtlMs: 60_000,
    });

    const res = await svc.enrichTeamCaptains(makeMatch());
    assert.equal(res.searchGroundingUsed, false);
    assert.equal(res.teams[0].verificationStatus, 'UNAVAILABLE');
  });
});
