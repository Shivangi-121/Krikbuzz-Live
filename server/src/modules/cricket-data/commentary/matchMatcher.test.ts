import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { deduplicateCommentaryEvents } from './commentary.service';
import { evaluateCrossProviderMatch, type MatchCandidate } from './matchMatcher';
import type { NormalizedCommentaryEvent } from '../cricketData.types';

describe('evaluateCrossProviderMatch', () => {
  const basePrimary: MatchCandidate = {
    provider: 'sportscore',
    externalId: 'australia-vs-new-zealand',
    teamA: 'Australia',
    teamB: 'New Zealand',
    tournament: 'Test Series Australia vs New Zealand',
    format: 'TEST',
    venue: 'Melbourne Cricket Ground, Melbourne',
    startedAt: '2026-12-25T23:30:00Z',
  };

  it('REJECTS matching on team names alone (prevents cross-meeting mismatch)', () => {
    const result = evaluateCrossProviderMatch(basePrimary, {
      provider: 'sportmonks',
      externalId: '999',
      teamA: 'Australia',
      teamB: 'New Zealand',
      tournament: null,
      format: null,
      venue: null,
      startedAt: null,
    });

    assert.equal(result.matched, false);
    assert.equal(result.confidence, 0.45);
  });

  it('ACCEPTS high-confidence match across teams (swapped), date, format, and tournament', () => {
    const result = evaluateCrossProviderMatch(basePrimary, {
      provider: 'sportmonks',
      externalId: '555',
      teamA: 'New Zealand',
      teamB: 'Australia',
      tournament: 'Australia vs New Zealand Test Series',
      format: 'Test',
      venue: 'Melbourne Cricket Ground',
      startedAt: '2026-12-26T00:00:00Z',
    });

    assert.equal(result.matched, true);
    assert.ok(result.confidence >= 0.75);
  });

  it('REJECTS when teams do not match', () => {
    const result = evaluateCrossProviderMatch(basePrimary, {
      ...basePrimary,
      teamA: 'India',
      teamB: 'England',
    });
    assert.equal(result.matched, false);
    assert.equal(result.confidence, 0);
  });
});

describe('deduplicateCommentaryEvents', () => {
  it('deduplicates by externalEventId and keeps non-empty commentary', () => {
    const events: NormalizedCommentaryEvent[] = [
      {
        externalEventId: 'ev-1',
        inningsNumber: 1,
        overNumber: 0,
        ballInOver: 1,
        runs: 4,
        extraRuns: 0,
        isWicket: false,
        isBoundary: true,
        isFour: true,
        isSix: false,
        commentary: null,
        commentarySource: null,
        timestamp: null,
      },
      {
        externalEventId: 'ev-1',
        inningsNumber: 1,
        overNumber: 0,
        ballInOver: 1,
        runs: 4,
        extraRuns: 0,
        isWicket: false,
        isBoundary: true,
        isFour: true,
        isSix: false,
        commentary: 'Crisp cover drive for four!',
        commentarySource: 'provider',
        timestamp: '2026-12-26T12:00:00Z',
      },
    ];

    const deduped = deduplicateCommentaryEvents(events);
    assert.equal(deduped.length, 1);
    assert.equal(deduped[0].commentary, 'Crisp cover drive for four!');
    assert.equal(deduped[0].commentarySource, 'provider');
  });
});
