import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AskTheMatchResponse, VerifiedMatchFacts } from '../modules/ai/ai.types';
import {
  AskMatchCacheService,
  type AskCacheStore,
} from '../modules/ai/askMatchCache.service';
import {
  buildContextFingerprint,
  classifyQuestionCategory,
  computeQuestionSimilarity,
  normalizeQuestion,
} from '../modules/ai/askMatchCache.utils';

class InMemoryAskCacheStore implements AskCacheStore {
  private readonly kv = new Map<string, { value: string; expiresAt: number }>();
  private readonly indexes = new Map<string, Record<string, string>>();
  private readonly locks = new Map<string, { token: string; expiresAt: number }>();

  public async get(key: string): Promise<string | null> {
    const entry = this.kv.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.kv.delete(key);
      return null;
    }
    return entry.value;
  }

  public async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    this.kv.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  public async getIndex(indexKey: string): Promise<Record<string, string>> {
    return { ...(this.indexes.get(indexKey) ?? {}) };
  }

  public async setIndexEntry(
    indexKey: string,
    questionHash: string,
    normalizedQuestion: string
  ): Promise<void> {
    const existing = this.indexes.get(indexKey) ?? {};
    existing[questionHash] = normalizedQuestion;
    this.indexes.set(indexKey, existing);
  }

  public async acquireLock(lockKey: string, token: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    const existing = this.locks.get(lockKey);
    if (existing && existing.expiresAt > now) return false;
    this.locks.set(lockKey, { token, expiresAt: now + ttlMs });
    return true;
  }

  public async releaseLock(lockKey: string, token: string): Promise<boolean> {
    const existing = this.locks.get(lockKey);
    if (!existing || existing.token !== token) return false;
    this.locks.delete(lockKey);
    return true;
  }
}

function makeFacts(overrides: Partial<VerifiedMatchFacts> = {}): VerifiedMatchFacts {
  return {
    matchId: 'demo',
    title: 'India vs Australia',
    status: 'LIVE',
    statusText: 'In progress',
    tournament: 'T20 Series',
    format: 'T20',
    venue: 'MCG',
    currentInnings: 1,
    inningsSummary: [
      {
        inningsNumber: 1,
        teamName: 'India',
        runs: 100,
        wickets: 2,
        overs: '12.0',
        runRate: '8.33',
      },
    ],
    topBatter: null,
    topBowler: null,
    target: null,
    requiredRunRate: null,
    ...overrides,
  };
}

const okAnswer = (answer = 'India are 100/2 in 12.0 overs.'): AskTheMatchResponse => ({
  answer,
  source: 'verified_match_data',
  aiUsed: true,
  model: 'openai/gpt-oss-20b',
});

describe('AskMatchCache — Unit Tests (Normalization, Semantic, Single-Flight, Invalidation)', () => {
  it('classifies live_state vs stable questions and normalizes cricket phrasing', () => {
    assert.equal(classifyQuestionCategory('What is the current score?'), 'live_state');
    assert.equal(classifyQuestionCategory('Explain the venue history'), 'stable');
    assert.equal(
      normalizeQuestion('Can you please tell me the current score right now?!'),
      normalizeQuestion("What's the match score?")
    );
  });

  it('reuses cached answer for exact & semantically equivalent questions (0 extra Groq calls)', async () => {
    const cache = new AskMatchCacheService({ store: new InMemoryAskCacheStore() });
    const facts = makeFacts();
    let groqCalls = 0;

    const first = await cache.getOrCompute('What is the current score?', facts, async () => {
      groqCalls += 1;
      return okAnswer();
    });
    assert.equal(first.cacheStatus, 'miss');
    assert.equal(groqCalls, 1);

    const exact = await cache.getOrCompute('what is the current score?!', facts, async () => {
      groqCalls += 1;
      return okAnswer('Should not be called');
    });
    assert.equal(exact.cacheStatus, 'exact_hit');
    assert.equal(groqCalls, 1);

    const similar = await cache.getOrCompute(
      'Can you please tell me the current score right now?',
      facts,
      async () => {
        groqCalls += 1;
        return okAnswer('Should not be called');
      }
    );
    assert.ok(similar.cacheStatus === 'exact_hit' || similar.cacheStatus === 'semantic_hit');
    assert.equal(groqCalls, 1);
  });

  it('never reuses answers for materially different questions', () => {
    const score = normalizeQuestion('What is the current score?');
    const target = normalizeQuestion('What is the target?');
    const mostRuns = normalizeQuestion('Who has the most runs?');
    const mostWickets = normalizeQuestion('Who has the most wickets?');
    const inn1 = normalizeQuestion('What is the score in innings 1?');
    const inn2 = normalizeQuestion('What is the score in innings 2?');

    assert.equal(computeQuestionSimilarity(score, target), 0);
    assert.equal(computeQuestionSimilarity(mostRuns, mostWickets), 0);
    assert.equal(computeQuestionSimilarity(inn1, inn2), 0);
  });

  it('deduplicates concurrent identical requests via single-flight lock (only 1 Groq call)', async () => {
    const sharedStore = new InMemoryAskCacheStore();
    const instA = new AskMatchCacheService({ store: sharedStore, lockPollMs: 15, lockWaitMs: 2000 });
    const instB = new AskMatchCacheService({ store: sharedStore, lockPollMs: 15, lockWaitMs: 2000 });
    const facts = makeFacts();
    let groqCalls = 0;

    const compute = async () => {
      groqCalls += 1;
      await new Promise((r) => setTimeout(r, 80));
      return okAnswer('Shared single-flight answer');
    };

    const [a, b] = await Promise.all([
      instA.getOrCompute('Who is dominating?', facts, compute),
      instB.getOrCompute('Who is dominating?', facts, compute),
    ]);

    assert.equal(groqCalls, 1);
    assert.equal(a.response.answer, 'Shared single-flight answer');
    assert.equal(b.response.answer, 'Shared single-flight answer');
  });

  it('invalidates live_state on score change while preserving stable answers and isolating matches', async () => {
    const cache = new AskMatchCacheService({ store: new InMemoryAskCacheStore() });
    const facts1 = makeFacts();
    const facts2 = makeFacts({
      inningsSummary: [
        {
          inningsNumber: 1,
          teamName: 'India',
          runs: 106,
          wickets: 2,
          overs: '12.1',
          runRate: '8.71',
        },
      ],
    });
    const otherMatch = makeFacts({ matchId: 'other-match' });

    assert.notEqual(
      buildContextFingerprint(facts1, 'live_state'),
      buildContextFingerprint(facts2, 'live_state')
    );
    assert.equal(
      buildContextFingerprint(facts1, 'stable'),
      buildContextFingerprint(facts2, 'stable')
    );

    let groqCalls = 0;
    const countCall = async () => {
      groqCalls += 1;
      return okAnswer(`Answer #${groqCalls}`);
    };

    await cache.getOrCompute('What is the current score?', facts1, countCall);
    await cache.getOrCompute('What is the current score?', facts2, countCall);
    assert.equal(groqCalls, 2, 'Live score change must invalidate live_state cache');

    await cache.getOrCompute('Explain the venue history', facts1, countCall);
    await cache.getOrCompute('Explain the venue history', facts2, countCall);
    assert.equal(groqCalls, 3, 'Stable question must survive unrelated score updates');

    await cache.getOrCompute('What is the current score?', otherMatch, countCall);
    assert.equal(groqCalls, 4, 'Different matches must never share cached answers');
  });

  it('never caches failed Groq calls or non-AI fallbacks and survives Redis outage', async () => {
    const cache = new AskMatchCacheService({ store: new InMemoryAskCacheStore() });
    const facts = makeFacts();

    await assert.rejects(() =>
      cache.getOrCompute('Score?', facts, async () => {
        throw new Error('429');
      })
    );
    let groqCalls = 0;
    const fallback = await cache.getOrCompute('Score?', facts, async () => {
      groqCalls += 1;
      return { answer: 'Fallback', source: 'verified_match_data', aiUsed: false, model: null };
    });
    assert.equal(fallback.cacheStatus, 'miss');
    await cache.getOrCompute('Score?', facts, async () => {
      groqCalls += 1;
      return okAnswer('Real AI answer');
    });
    assert.equal(groqCalls, 2, 'Non-AI fallback must not be cached');

    // Redis outage falls back cleanly without crashing
    const brokenStore: AskCacheStore = {
      get: async () => {
        throw new Error('Redis down');
      },
      set: async () => {
        throw new Error('Redis down');
      },
      getIndex: async () => {
        throw new Error('Redis down');
      },
      setIndexEntry: async () => {
        throw new Error('Redis down');
      },
      acquireLock: async () => {
        throw new Error('Redis down');
      },
      releaseLock: async () => {
        throw new Error('Redis down');
      },
    };
    const outageCache = new AskMatchCacheService({ store: brokenStore });
    const res = await outageCache.getOrCompute('Score?', facts, async () => okAnswer('Live'));
    assert.equal(res.cacheStatus, 'bypass');
    assert.equal(res.response.answer, 'Live');
  });

  it('prevents non-owner from releasing another worker lock', async () => {
    const store = new InMemoryAskCacheStore();
    assert.equal(await store.acquireLock('k1', 'owner-A', 5000), true);
    assert.equal(await store.acquireLock('k1', 'owner-B', 5000), false);
    assert.equal(await store.releaseLock('k1', 'owner-B'), false);
    assert.equal(await store.releaseLock('k1', 'owner-A'), true);
  });
});
