import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  extractSportScoreSlug,
  mapSportScoreMatchToLive,
  mapSportScoreStatus,
} from './sportscore.provider';

describe('SportScoreProvider mappers', () => {
  it('maps SportScore statuses accurately', () => {
    assert.equal(mapSportScoreStatus('live'), 'LIVE');
    assert.equal(mapSportScoreStatus('interrupted'), 'LIVE');
    assert.equal(mapSportScoreStatus('finished'), 'COMPLETED');
    assert.equal(mapSportScoreStatus('abandoned'), 'ABANDONED');
    assert.equal(mapSportScoreStatus('upcoming'), 'UPCOMING');
  });

  it('extracts match slug from url when explicit slug/id are absent', () => {
    const slug = extractSportScoreSlug({
      home: 'Australia',
      away: 'New Zealand',
      status: 'live',
      url: '/cricket/match/australia-vs-new-zealand/',
    });
    assert.equal(slug, 'australia-vs-new-zealand');
  });

  it('maps live match innings, format, and team info cleanly', () => {
    const mapped = mapSportScoreMatchToLive(
      {
        home: 'Australia',
        away: 'New Zealand',
        home_slug: 'australia',
        away_slug: 'new-zealand',
        home_logo: 'https://img.example.com/aus.png',
        away_logo: 'https://img.example.com/nz.png',
        home_innings: [{ runs: 81, wickets: 3, overs: '29', super_over: false }],
        away_innings: [{ runs: 0, wickets: 0, overs: '0', super_over: false }],
        competition: 'Test Series Australia vs New Zealand',
        status: 'live',
        status_text: 'End of day',
        url: '/cricket/match/australia-vs-new-zealand/',
      },
      '2026-12-26T17:30:00.000Z'
    );

    assert.equal(mapped.provider, 'sportscore');
    assert.equal(mapped.externalId, 'australia-vs-new-zealand');
    assert.equal(mapped.status, 'LIVE');
    assert.equal(mapped.format, 'TEST');
    assert.equal(mapped.score, 81);
    assert.equal(mapped.wickets, 3);
    assert.equal(mapped.overs, '29');
    assert.equal(mapped.innings.length, 1); // away innings 0/0 (0) is omitted
    assert.equal(mapped.battingTeam, 'Australia');
    assert.equal(mapped.bowlingTeam, 'New Zealand');
  });
});
