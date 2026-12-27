import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import dotenv from 'dotenv';
import { connectRedisBundle, sanitizeRedisError } from '../config/redis';
import type { VerifiedMatchFacts } from '../modules/ai/ai.types';
import {
  AskMatchCacheService,
  RedisAskMatchCacheStore,
} from '../modules/ai/askMatchCache.service';

dotenv.config();
const redisUrl = process.env.REDIS_URL?.trim();

function makeFacts(matchId: string, runs: number): VerifiedMatchFacts {
  return {
    matchId,
    title: 'India vs Australia (Redis Cache Test)',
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
        overs: '10.0',
        runRate: (runs / 10).toFixed(2),
      },
    ],
    topBatter: null,
    topBowler: null,
    target: null,
    requiredRunRate: null,
  };
}

describe('AskMatchCache — Real Upstash TLS Redis Integration Tests', () => {
  it('shares cached answer across two instances, runs single-flight lock, and invalidates on score change', async () => {
    if (!redisUrl) {
      throw new Error('REDIS_URL is required in server/.env to run askMatchCache.integration.test.ts');
    }

    let bundleA;
    let bundleB;
    try {
      bundleA = await connectRedisBundle(redisUrl, { label: 'askCache-A', maxRetries: 2 });
      bundleB = await connectRedisBundle(redisUrl, { label: 'askCache-B', maxRetries: 2 });
    } catch (err) {
      throw new Error(`Redis connection failed: ${sanitizeRedisError(err)}`);
    }

    const matchId = `ask-cache-int-${Date.now()}`;
    const cacheA = new AskMatchCacheService({
      store: new RedisAskMatchCacheStore(bundleA.commandClient),
      liveStateTtlSeconds: 60,
      lockPollMs: 40,
      lockWaitMs: 3000,
    });
    const cacheB = new AskMatchCacheService({
      store: new RedisAskMatchCacheStore(bundleB.commandClient),
      liveStateTtlSeconds: 60,
      lockPollMs: 40,
      lockWaitMs: 3000,
    });

    try {
      const facts1 = makeFacts(matchId, 110);
      let groqCalls = 0;

      // 1. Concurrent identical requests across TWO instances -> only 1 Groq call
      const [r1, r2] = await Promise.all([
        cacheA.getOrCompute('What is the current score?', facts1, async () => {
          groqCalls += 1;
          await new Promise((r) => setTimeout(r, 120));
          return {
            answer: 'India are 110/2 after 10.0 overs.',
            source: 'verified_match_data',
            aiUsed: true,
            model: 'openai/gpt-oss-20b',
          };
        }),
        cacheB.getOrCompute('What is the current score?', facts1, async () => {
          groqCalls += 1;
          await new Promise((r) => setTimeout(r, 120));
          return {
            answer: 'India are 110/2 after 10.0 overs.',
            source: 'verified_match_data',
            aiUsed: true,
            model: 'openai/gpt-oss-20b',
          };
        }),
      ]);

      assert.equal(groqCalls, 1);
      assert.equal(r1.response.answer, 'India are 110/2 after 10.0 overs.');
      assert.equal(r2.response.answer, 'India are 110/2 after 10.0 overs.');

      // 2. Semantically equivalent question on instance B hits Redis (0 extra Groq calls)
      const r3 = await cacheB.getOrCompute(
        'Can you please tell me the current score right now?',
        facts1,
        async () => {
          groqCalls += 1;
          return {
            answer: 'Should not call Groq',
            source: 'verified_match_data',
            aiUsed: true,
            model: 'openai/gpt-oss-20b',
          };
        }
      );
      assert.equal(groqCalls, 1);
      assert.ok(r3.cacheStatus === 'exact_hit' || r3.cacheStatus === 'semantic_hit');

      // 3. Score change invalidates live-state answer
      const facts2 = makeFacts(matchId, 114);
      const r4 = await cacheA.getOrCompute('What is the current score?', facts2, async () => {
        groqCalls += 1;
        return {
          answer: 'India are 114/2 after 10.0 overs.',
          source: 'verified_match_data',
          aiUsed: true,
          model: 'openai/gpt-oss-20b',
        };
      });
      assert.equal(groqCalls, 2);
      assert.equal(r4.cacheStatus, 'miss');
      assert.equal(r4.response.answer, 'India are 114/2 after 10.0 overs.');
    } finally {
      await bundleA.close();
      await bundleB.close();
    }
  });
});
