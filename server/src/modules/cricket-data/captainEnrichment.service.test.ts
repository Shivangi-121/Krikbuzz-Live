import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CaptainEnrichmentService } from './captainEnrichment.service';
import type { NormalizedMatchDetail } from './cricketData.types';

function makeMatch(
  teamAName: string,
  teamBName: string,
  startedAt = '2026-12-24T13:30:00Z'
): NormalizedMatchDetail {
  return {
    provider: 'sportscore',
    externalId: 'india-vs-sri-lanka',
    title: `${teamAName} vs ${teamBName}`,
    teamA: { id: 'team-a', name: teamAName, code: 'TA', logoUrl: null },
    teamB: { id: 'team-b', name: teamBName, code: 'TB', logoUrl: null },
    tournament: 'T20 International Series',
    format: 'T20I',
    venue: 'Wankhede Stadium, Mumbai',
    status: 'LIVE',
    statusText: 'In progress',
    currentInnings: 1,
    battingTeam: teamAName,
    bowlingTeam: teamBName,
    score: 50,
    wickets: 1,
    overs: '6.0',
    runRate: '8.33',
    requiredRunRate: null,
    target: null,
    innings: [],
    startedAt,
    lastSyncedAt: new Date().toISOString(),
    players: [],
  };
}

describe('CaptainEnrichmentService', () => {
  it('returns match unchanged when Sportmonks token is not configured', async () => {
    const svc = new CaptainEnrichmentService({
      baseUrl: 'https://cricket.sportmonks.com/api/v2.0',
      apiToken: undefined,
      timeoutMs: 5000,
    });
    const match = makeMatch('India', 'Sri Lanka');
    const result = await svc.enrichMatchDetail(match);
    assert.equal(result.teamA.captain, undefined);
    assert.equal(result.teamB.captain, undefined);
  });

  it('skips lookup when both teams already have verified captain data', async () => {
    const svc = new CaptainEnrichmentService({
      baseUrl: 'https://invalid.example.local',
      apiToken: 'fake-token',
      timeoutMs: 500,
    });
    const match = makeMatch('India', 'Sri Lanka');
    match.teamA.captain = {
      id: '2813',
      name: 'Shreyas Iyer',
      imageUrl: 'https://cdn.sportmonks.com/images/cricket/players/29/2813.png',
      role: 'Captain',
    };
    match.teamB.captain = {
      id: '166',
      name: 'Kusal Mendis',
      imageUrl: 'https://cdn.sportmonks.com/images/cricket/players/6/166.png',
      role: 'Captain',
    };
    const result = await svc.enrichMatchDetail(match);
    assert.equal(result.teamA.captain?.name, 'Shreyas Iyer');
    assert.equal(result.teamB.captain?.name, 'Kusal Mendis');
  });

  it('fails gracefully when supplementary provider request fails', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response('boom', { status: 500 })) as typeof fetch;

    try {
      const svc = new CaptainEnrichmentService({
        baseUrl: 'https://cricket.sportmonks.com/api/v2.0',
        apiToken: 'fake-token',
        timeoutMs: 2000,
      });
      const result = await svc.enrichMatchDetail(makeMatch('Australia', 'New Zealand'));
      assert.equal(result.teamA.captain, undefined);
      assert.equal(result.teamB.captain, undefined);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('maps verified captains to the right team even when provider swaps home/away', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          data: [
            {
              id: 71111,
              type: 'T20I',
              starting_at: '2026-12-24T13:30:00Z',
              localteam: { id: 39, name: 'Sri Lanka' },
              visitorteam: { id: 10, name: 'India' },
              league: { name: 'T20 International Series' },
              venue: { name: 'Wankhede Stadium', city: 'Mumbai' },
              lineup: [
                {
                  id: 2813,
                  fullname: 'Shreyas Iyer',
                  image_path: 'https://cdn.sportmonks.com/images/cricket/players/29/2813.png',
                  lineup: { team_id: 10, captain: true },
                },
                {
                  id: 166,
                  fullname: 'Kusal Mendis',
                  image_path: null,
                  lineup: { team_id: 39, captain: true },
                },
              ],
            },
          ],
        }),
        { status: 200 }
      )) as typeof fetch;

    try {
      const svc = new CaptainEnrichmentService({
        baseUrl: 'https://cricket.sportmonks.com/api/v2.0',
        apiToken: 'fake-token',
        timeoutMs: 2000,
      });
      const result = await svc.enrichMatchDetail(makeMatch('India', 'Sri Lanka'));
      assert.equal(result.teamA.captain?.name, 'Shreyas Iyer');
      assert.equal(result.teamA.captain?.id, '2813');
      assert.equal(
        result.teamA.captain?.imageUrl,
        'https://cdn.sportmonks.com/images/cricket/players/29/2813.png'
      );
      assert.equal(result.teamB.captain?.name, 'Kusal Mendis');
      assert.equal(result.teamB.captain?.imageUrl, null);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
