import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { VerifiedMatchFacts } from '../modules/ai/ai.types';
import {
  AskMatchCacheService,
  type AskCacheStore,
} from '../modules/ai/askMatchCache.service';
import { GroqApiError, type GroqClient } from '../modules/ai/groq.client';
import { MatchAssistantService } from '../modules/ai/matchAssistant.service';
import type { CommentaryGenerationClient } from '../modules/commentary/commentary.types';

function makeFacts(runs = 100): VerifiedMatchFacts {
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
        runs,
        wickets: 2,
        overs: '12.0',
        runRate: (runs / 12).toFixed(2),
      },
    ],
    topBatter: null,
    topBowler: null,
    target: null,
    requiredRunRate: null,
  };
}

class MemoryStore implements AskCacheStore {
  private readonly kv = new Map<string, string>();
  private readonly idx = new Map<string, Record<string, string>>();
  private readonly locks = new Map<string, string>();

  async get(k: string) {
    return this.kv.get(k) ?? null;
  }
  async set(k: string, v: string) {
    this.kv.set(k, v);
  }
  async getIndex(k: string) {
    return { ...(this.idx.get(k) ?? {}) };
  }
  async setIndexEntry(k: string, h: string, n: string) {
    const cur = this.idx.get(k) ?? {};
    cur[h] = n;
    this.idx.set(k, cur);
  }
  async acquireLock(k: string, token: string) {
    if (this.locks.has(k)) return false;
    this.locks.set(k, token);
    return true;
  }
  async releaseLock(k: string, token: string) {
    if (this.locks.get(k) !== token) return false;
    this.locks.delete(k);
    return true;
  }
}

describe('Dual-Provider Ask the Match Fallback (Groq Primary -> Gemini Fallback)', () => {
  it('calls Groq once and Gemini zero times on Groq success', async () => {
    let groqCalls = 0;
    let geminiCalls = 0;
    const groq = {
      model: 'openai/gpt-oss-20b',
      isConfigured: () => true,
      createChatCompletion: async () => {
        groqCalls += 1;
        return 'India are 100/2 in 12.0 overs.';
      },
    } as unknown as GroqClient;
    const gemini: CommentaryGenerationClient = {
      model: 'gemini-3.5-flash-lite',
      isConfigured: () => true,
      generateCommentary: async () => {
        geminiCalls += 1;
        return 'Should not be called';
      },
    };

    const assistant = new MatchAssistantService(groq, gemini);
    const res = await assistant.answerQuestion('What is the score?', makeFacts());
    assert.equal(groqCalls, 1);
    assert.equal(geminiCalls, 0);
    assert.equal(res.provider, 'groq');
    assert.equal(res.fallbackUsed, false);
  });

  it('falls back to Gemini ONCE on Groq 429/503/timeout, caches with provider=gemini, and skips both on cache hit', async () => {
    for (const [label, err] of [
      ['429', new GroqApiError('limit', 429, 'rate_limited', '30')],
      ['503', new GroqApiError('down', 503, 'provider_unavailable')],
      ['504', new GroqApiError('timeout', 504, 'timeout')],
    ] as const) {
      let groqCalls = 0;
      let geminiCalls = 0;
      const groq = {
        model: 'openai/gpt-oss-20b',
        isConfigured: () => true,
        createChatCompletion: async () => {
          groqCalls += 1;
          throw err;
        },
      } as unknown as GroqClient;
      const gemini: CommentaryGenerationClient = {
        model: 'gemini-3.5-flash-lite',
        isConfigured: () => true,
        generateCommentary: async () => {
          geminiCalls += 1;
          return `Gemini fallback (${label}): India are 100/2.`;
        },
      };

      const cache = new AskMatchCacheService({ store: new MemoryStore() });
      const assistant = new MatchAssistantService(groq, gemini);
      const facts = makeFacts();

      const first = await cache.getOrCompute('What is the score?', facts, () =>
        assistant.answerQuestion('What is the score?', facts)
      );
      assert.equal(groqCalls, 1);
      assert.equal(geminiCalls, 1);
      assert.equal(first.response.provider, 'gemini');
      assert.equal(first.response.fallbackUsed, true);
      assert.equal(first.response.cacheHit, false);

      // Subsequent identical call hits Redis -> 0 Groq calls, 0 Gemini calls, preserves provider='gemini'
      const hit = await cache.getOrCompute('What is the score?', facts, () =>
        assistant.answerQuestion('What is the score?', facts)
      );
      assert.equal(groqCalls, 1);
      assert.equal(geminiCalls, 1);
      assert.equal(hit.response.provider, 'gemini');
      assert.equal(hit.response.fallbackUsed, true);
      assert.equal(hit.response.cacheHit, true);
    }
  });

  it('returns graceful 503 when both providers fail and rejects empty Gemini output', async () => {
    const groq = {
      model: 'openai/gpt-oss-20b',
      isConfigured: () => true,
      createChatCompletion: async () => {
        throw new GroqApiError('down', 503, 'provider_unavailable');
      },
    } as unknown as GroqClient;
    const emptyGemini: CommentaryGenerationClient = {
      model: 'gemini-3.5-flash-lite',
      isConfigured: () => true,
      generateCommentary: async () => '  ',
    };
    const assistant = new MatchAssistantService(groq, emptyGemini);

    await assert.rejects(
      () => assistant.answerQuestion('What is the score?', makeFacts()),
      (err: unknown) => err instanceof GroqApiError && err.statusCode === 503
    );
  });

  it('shares identical fallback context across both providers and deduplicates concurrent requests', async () => {
    let groqPrompt = '';
    let geminiPrompt = '';
    let groqCalls = 0;
    let geminiCalls = 0;
    const groq = {
      model: 'openai/gpt-oss-20b',
      isConfigured: () => true,
      createChatCompletion: async (opts: { messages: Array<{ content: string }> }) => {
        groqCalls += 1;
        groqPrompt = opts.messages[1].content;
        throw new GroqApiError('limit', 429, 'unknown_rate_limit');
      },
    } as unknown as GroqClient;
    const gemini: CommentaryGenerationClient = {
      model: 'gemini-3.5-flash-lite',
      isConfigured: () => true,
      generateCommentary: async ({ prompt }) => {
        geminiCalls += 1;
        geminiPrompt = prompt;
        await new Promise((r) => setTimeout(r, 60));
        return 'India are 100/2.';
      },
    };

    const store = new MemoryStore();
    const cacheA = new AskMatchCacheService({ store, lockPollMs: 15, lockWaitMs: 2000 });
    const cacheB = new AskMatchCacheService({ store, lockPollMs: 15, lockWaitMs: 2000 });
    const assistant = new MatchAssistantService(groq, gemini);
    const facts = makeFacts();

    const [a, b] = await Promise.all([
      cacheA.getOrCompute('Who is leading?', facts, () =>
        assistant.answerQuestion('Who is leading?', facts)
      ),
      cacheB.getOrCompute('Who is leading?', facts, () =>
        assistant.answerQuestion('Who is leading?', facts)
      ),
    ]);

    assert.equal(groqCalls, 1);
    assert.equal(geminiCalls, 1);
    assert.equal(groqPrompt, geminiPrompt);
    assert.equal(a.response.provider, 'gemini');
    assert.equal(b.response.provider, 'gemini');
  });
});
