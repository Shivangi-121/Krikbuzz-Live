import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  extractCaptainsFromFixture,
  findBestSportmonksFixture,
  verifySportmonksPlayerImage,
  type EvalFixture,
} from './sportmonksEval.client';

const SAMPLE_FIXTURE: EvalFixture = {
  id: 71111,
  type: 'T20I',
  status: 'Finished',
  starting_at: '2026-12-24T13:30:00Z',
  localteam: { id: 10, name: 'India' },
  visitorteam: { id: 39, name: 'Sri Lanka' },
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
      image_path: 'https://cdn.sportmonks.com/images/cricket/players/6/166.png',
      lineup: { team_id: 39, captain: true },
    },
    {
      id: 999,
      fullname: 'Regular Player',
      image_path: 'https://cdn.sportmonks.com/images/cricket/players/1/999.png',
      lineup: { team_id: 10, captain: false },
    },
  ],
};

describe('verifySportmonksPlayerImage', () => {
  it('accepts official Sportmonks CDN URL matching the exact player ID', () => {
    const res = verifySportmonksPlayerImage(
      'https://cdn.sportmonks.com/images/cricket/players/29/2813.png',
      2813
    );
    assert.equal(res.valid, true);
  });

  it('rejects valid HTTPS image URL from untrusted host or wrong player ID', () => {
    assert.equal(
      verifySportmonksPlayerImage('https://example.com/images/2813.png', 2813).valid,
      false
    );
    assert.equal(
      verifySportmonksPlayerImage(
        'https://cdn.sportmonks.com/images/cricket/players/6/166.png',
        2813
      ).valid,
      false
    );
    assert.equal(verifySportmonksPlayerImage(null, 2813).valid, false);
  });
});

describe('extractCaptainsFromFixture', () => {
  it('extracts only designated captains mapped strictly by team_id', () => {
    const captains = extractCaptainsFromFixture(SAMPLE_FIXTURE);
    assert.equal(captains.length, 2);
    assert.equal(captains[0].fullName, 'Shreyas Iyer');
    assert.equal(captains[0].teamName, 'India');
    assert.equal(captains[0].imageVerifiedForPlayer, true);
    assert.equal(captains[1].fullName, 'Kusal Mendis');
    assert.equal(captains[1].teamName, 'Sri Lanka');
  });

  it('returns empty array when lineup is missing', () => {
    assert.deepEqual(extractCaptainsFromFixture({ ...SAMPLE_FIXTURE, lineup: undefined }), []);
  });
});

describe('findBestSportmonksFixture', () => {
  it('rejects matching by team names alone', () => {
    const { fixture, confidence } = findBestSportmonksFixture(
      {
        provider: 'sportscore',
        externalId: 'ind-sl',
        teamA: 'India',
        teamB: 'Sri Lanka',
        tournament: null,
        format: null,
        venue: null,
        startedAt: null,
      },
      [SAMPLE_FIXTURE]
    );
    assert.equal(fixture, null);
    assert.equal(confidence, 0);
  });

  it('matches when team names, date, format, and competition align', () => {
    const { fixture, confidence } = findBestSportmonksFixture(
      {
        provider: 'sportscore',
        externalId: 'ind-sl',
        teamA: 'Sri Lanka',
        teamB: 'India',
        tournament: 'T20 International Series',
        format: 'T20I',
        venue: 'Wankhede Stadium',
        startedAt: '2026-12-24T14:00:00Z',
      },
      [SAMPLE_FIXTURE]
    );
    assert.equal(fixture?.id, 71111);
    assert.ok(confidence >= 0.75);
  });
});
