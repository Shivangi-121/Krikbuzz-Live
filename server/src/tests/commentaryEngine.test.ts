import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { InMemoryCommentaryRepository } from '../modules/commentary/commentary.repository';
import { CommentaryEngineService } from '../modules/commentary/commentaryEngine.service';
import type {
  CommentaryGenerationClient,
  PersistedAICommentaryRecord,
} from '../modules/commentary/commentary.types';
import {
  buildCommentaryEventKey,
  classifyCommentaryEvent,
  isEventEligibleForCommentary,
  normalizeDeliveryEvent,
} from '../modules/commentary/commentaryEvent.service';
import {
  GeminiApiError,
  sanitizeCommentaryOutput,
} from '../modules/commentary/geminiCommentary.client';
import { validateGeneratedCommentary } from '../modules/commentary/commentaryValidator';

function makeBaseEvent(overrides: Record<string, unknown> = {}) {
  return {
    matchId: 'match-1',
    externalMatchId: 'ext-1',
    inningsNumber: 1,
    overNumber: 2,
    ballNumber: 4,
    providerDeliveryId: 'del-104',
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    batter: 'Virat Kohli',
    bowler: 'Mitchell Starc',
    batsmanRuns: 4,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    wicketType: null,
    isEndOfOver: false,
    eventTimestamp: '2026-12-27T13:30:00.000Z',
    sourceProvider: 'sportmonks',
    ...overrides,
  };
}

describe('Gemini AI Live Commentary Engine (unit)', () => {
  it('normalizes legal vs illegal deliveries and rejects invalid payloads', () => {
    const wide = normalizeDeliveryEvent(
      makeBaseEvent({ extraType: 'WIDE', batsmanRuns: 0, extraRuns: 1 })
    );
    assert.equal(wide.isLegal, false);
    assert.equal(wide.totalRuns, 1);

    const noBall = normalizeDeliveryEvent(
      makeBaseEvent({ extraType: 'NO_BALL', batsmanRuns: 4, extraRuns: 1 })
    );
    assert.equal(noBall.isLegal, false);
    assert.equal(noBall.totalRuns, 5);

    const bye = normalizeDeliveryEvent(
      makeBaseEvent({ extraType: 'BYE', batsmanRuns: 0, extraRuns: 2 })
    );
    assert.equal(bye.isLegal, true);
    assert.equal(bye.totalRuns, 2);

    const legBye = normalizeDeliveryEvent(
      makeBaseEvent({ extraType: 'LEG_BYE', batsmanRuns: 0, extraRuns: 1 })
    );
    assert.equal(legBye.isLegal, true);
    assert.equal(legBye.totalRuns, 1);

    assert.throws(() => normalizeDeliveryEvent(makeBaseEvent({ matchId: '' })));
    assert.throws(() => normalizeDeliveryEvent(makeBaseEvent({ inningsNumber: 0 })));
    assert.throws(() => normalizeDeliveryEvent(makeBaseEvent({ batsmanRuns: -1 })));
  });

  it('builds stable deduplication keys and filters events by policy', () => {
    const ev = normalizeDeliveryEvent(makeBaseEvent());
    assert.equal(buildCommentaryEventKey(ev), 'sportmonks:match-1:delivery:del-104');
    assert.equal(classifyCommentaryEvent(ev), 'FOUR');
    assert.equal(isEventEligibleForCommentary(ev, 'highlights'), true);

    const dot = normalizeDeliveryEvent(
      makeBaseEvent({ providerDeliveryId: null, batsmanRuns: 0, isEndOfOver: false })
    );
    assert.equal(classifyCommentaryEvent(dot), 'DOT');
    assert.equal(isEventEligibleForCommentary(dot, 'highlights'), false);
    assert.equal(isEventEligibleForCommentary(dot, 'all'), true);

    const endOverDot = normalizeDeliveryEvent(
      makeBaseEvent({ batsmanRuns: 0, isEndOfOver: true })
    );
    assert.equal(isEventEligibleForCommentary(endOverDot, 'highlights'), true);
  });

  it('sanitizes generated commentary output cleanly', () => {
    const clean = sanitizeCommentaryOutput('  "That races away!\u0007 ```md\nfoo```  FOUR!"  ');
    assert.equal(clean, 'That races away! FOUR!');
    assert.ok(sanitizeCommentaryOutput('word '.repeat(200), 120).length <= 120);
  });

  it('generates, persists, and broadcasts once — skips duplicates and disabled demo', async () => {
    let calls = 0;
    let capturedPrompt = '';
    const broadcasts: PersistedAICommentaryRecord[] = [];
    const client: CommentaryGenerationClient = {
      model: 'gemini-3.5-flash-lite',
      isConfigured: () => true,
      generateCommentary: async ({ prompt }) => {
        calls += 1;
        capturedPrompt = prompt;
        return 'Cracked through cover for FOUR!';
      },
    };

    const engine = new CommentaryEngineService({
      client,
      repository: new InMemoryCommentaryRepository(),
      enabled: true,
      language: 'hinglish',
      policy: 'highlights',
      demoEnabled: false,
      maxConcurrency: 1,
      maxQueueSize: 5,
      maxPerMatch: 2,
      onCommentaryPersisted: (rec) => broadcasts.push(rec),
    });

    // Demo skipped when demoEnabled=false
    assert.equal(engine.enqueueVerifiedDelivery(makeBaseEvent({ matchId: 'demo' }), { isDemo: true }), false);

    const ev = normalizeDeliveryEvent(makeBaseEvent());
    const first = await engine.processEvent(ev);
    const second = await engine.processEvent(ev);

    assert.ok(first);
    assert.equal(second, null);
    assert.equal(calls, 1);
    assert.equal(broadcasts.length, 1);
    assert.match(capturedPrompt, /Virat Kohli/);
    assert.match(capturedPrompt, /Mitchell Starc/);
    assert.equal(first.language, 'hinglish');
    assert.equal(first.provider, 'gemini');
    assert.equal(first.source, 'ai_generated');
  });

  it('enters cooldown on Gemini 429 quota error without retry loops', async () => {
    let calls = 0;
    const client: CommentaryGenerationClient = {
      model: 'gemini-3.5-flash-lite',
      isConfigured: () => true,
      generateCommentary: async () => {
        calls += 1;
        throw new GeminiApiError('Quota exceeded', 429, 'quota_or_rate_limit', 120);
      },
    };

    const engine = new CommentaryEngineService({
      client,
      repository: new InMemoryCommentaryRepository(),
      enabled: true,
      language: 'english',
      policy: 'highlights',
      demoEnabled: true,
      maxConcurrency: 1,
      maxQueueSize: 10,
      maxPerMatch: 10,
    });

    const first = await engine.processEvent(normalizeDeliveryEvent(makeBaseEvent()));
    assert.equal(first, null);
    assert.equal(calls, 1);
    assert.ok(engine.getStatus().cooldownUntil);

    // Subsequent event during cooldown must NOT call Gemini again
    const queued = engine.enqueueVerifiedDelivery(
      makeBaseEvent({ providerDeliveryId: 'del-105' })
    );
    assert.equal(queued, false);
    assert.equal(calls, 1);
  });

  it('enforces bounded queue depth and per-match cap', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const client: CommentaryGenerationClient = {
      model: 'gemini-3.5-flash-lite',
      isConfigured: () => true,
      generateCommentary: async () => {
        await gate;
        return 'SIX!';
      },
    };

    const engine = new CommentaryEngineService({
      client,
      repository: new InMemoryCommentaryRepository(),
      enabled: true,
      language: 'english',
      policy: 'highlights',
      demoEnabled: true,
      maxConcurrency: 1,
      maxQueueSize: 2,
      maxPerMatch: 2,
    });

    assert.equal(engine.enqueueVerifiedDelivery(makeBaseEvent({ providerDeliveryId: 'd1' })), true);
    assert.equal(engine.enqueueVerifiedDelivery(makeBaseEvent({ providerDeliveryId: 'd2' })), true);
    // Duplicate rejected
    assert.equal(engine.enqueueVerifiedDelivery(makeBaseEvent({ providerDeliveryId: 'd1' })), false);
    // Over per-match cap rejected
    assert.equal(engine.enqueueVerifiedDelivery(makeBaseEvent({ providerDeliveryId: 'd3' })), false);

    release();
    await engine.stop();
  });

  it('rejects hallucinated Mitchell Starc name when bowler is null and rejects contradictions', async () => {
    const noNamesFour = normalizeDeliveryEvent(
      makeBaseEvent({ batter: null, bowler: null, batsmanRuns: 4, isWicket: false })
    );

    // Exact hallucination captured in real Gemini probe:
    const hallucinated =
      "Over 2.4: Mitchell Starc bowls, the batter hits a boundary. Four runs added to India's total.";
    const res1 = validateGeneratedCommentary(hallucinated, noNamesFour);
    assert.equal(res1.valid, false);
    assert.equal(res1.reason, 'unverified_player_name');

    // Engine must NOT persist or broadcast rejected output
    const repo = new InMemoryCommentaryRepository();
    const client: CommentaryGenerationClient = {
      model: 'gemini-3.5-flash-lite',
      isConfigured: () => true,
      generateCommentary: async () => hallucinated,
    };
    const engine = new CommentaryEngineService({
      client,
      repository: repo,
      enabled: true,
      language: 'english',
      policy: 'highlights',
      demoEnabled: true,
      maxConcurrency: 1,
      maxQueueSize: 5,
      maxPerMatch: 5,
    });
    const saved = await engine.processEvent(noNamesFour);
    assert.equal(saved, null);
    assert.equal(engine.getStatus().rejectedCount, 1);
    assert.equal(engine.getStatus().lastRejectionReason, 'unverified_player_name');
    assert.equal((await repo.listByMatch(noNamesFour.matchId)).length, 0);

    // Contradictory wicket / six / numeric runs checks
    assert.equal(
      validateGeneratedCommentary('What a wicket, clean bowled!', noNamesFour).reason,
      'contradicts_wicket_state'
    );
    assert.equal(
      validateGeneratedCommentary('Massive six into the stands!', noNamesFour).reason,
      'contradicts_six'
    );
    assert.equal(
      validateGeneratedCommentary('That adds 2 runs to the total.', noNamesFour).reason,
      'contradicts_runs'
    );
    const dot = normalizeDeliveryEvent(
      makeBaseEvent({ batter: null, bowler: null, batsmanRuns: 0, isWicket: false })
    );
    assert.equal(
      validateGeneratedCommentary('Brilliant boundary for four!', dot).reason,
      'contradicts_four'
    );
    // Clean grounded text passes
    assert.equal(
      validateGeneratedCommentary('Great boundary! Four runs added to India total.', noNamesFour)
        .valid,
      true
    );
  });
});
