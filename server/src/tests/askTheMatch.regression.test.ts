import assert from 'node:assert/strict';
import http from 'http';
import { describe, it } from 'node:test';
import { createApp } from '../app';
import { AppError } from '../middleware/errorHandler';
import { GroqApiError, GroqClient } from '../modules/ai/groq.client';
import {
  buildVerifiedMatchFactsFromDb,
  MatchAssistantService,
} from '../modules/ai/matchAssistant.service';
import type { CricketDataService } from '../modules/cricket-data/cricketData.service';
import { InMemorySlidingWindowRateLimiter } from '../utils/rateLimiter';

function makeStubCricketService(knownExternalId?: string): CricketDataService {
  return {
    getMatchDetails: async (id: string) => {
      if (knownExternalId && id === knownExternalId) {
        return {
          externalId: id,
          provider: 'sportscore',
          title: 'Australia vs New Zealand',
          tournament: 'Test Series',
          format: 'TEST',
          status: 'LIVE',
          statusText: 'In progress',
          venue: 'MCG',
          currentInnings: 1,
          battingTeam: 'Australia',
          bowlingTeam: 'New Zealand',
          score: 120,
          wickets: 2,
          overs: '35.0',
          runRate: '3.43',
          requiredRunRate: null,
          target: null,
          teamA: { id: 'aus', name: 'Australia', code: 'AUS', logoUrl: null },
          teamB: { id: 'nz', name: 'New Zealand', code: 'NZ', logoUrl: null },
          innings: [
            {
              inningsNumber: 1,
              teamId: 'aus',
              teamName: 'Australia',
              teamCode: 'AUS',
              runs: 120,
              wickets: 2,
              overs: '35.0',
              runRate: '3.43',
            },
          ],
          startedAt: null,
          lastSyncedAt: new Date().toISOString(),
          players: [],
        };
      }
      throw new AppError(`Match not found: ${id}`, 404);
    },
    getScorecard: async () => null,
  } as unknown as CricketDataService;
}

async function withServer(
  app: ReturnType<typeof createApp>,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind ephemeral port');
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

describe('Ask the Match Regression Suite', () => {
  it('resolves DB match (`demo`) without hitting external SportScore provider', async () => {
    const groq = new GroqClient({
      apiKey: undefined,
      baseUrl: 'https://api.groq.com/openai/v1',
      model: 'openai/gpt-oss-120b',
      timeoutMs: 5000,
    });
    const app = createApp({
      cricketDataService: makeStubCricketService(),
      matchAssistantService: new MatchAssistantService(groq),
      resolveAskDatabaseFacts: async (id) =>
        id === 'demo'
          ? buildVerifiedMatchFactsFromDb({
              id: 'demo',
              title: 'India vs Australia (Demo)',
              status: 'LIVE',
              statusText: null,
              tournament: null,
              format: 'T20',
              venue: 'MCG',
              currentInnings: 1,
              innings: [
                {
                  inningsNumber: 1,
                  battingTeam: 'India',
                  totalRuns: 45,
                  wickets: 1,
                  legalBalls: 30,
                },
              ],
            })
          : null,
    });

    await withServer(app, async (base) => {
      const res = await fetch(`${base}/api/matches/demo/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'What is the current score?' }),
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as { answer: string; source: string; aiUsed: boolean };
      assert.equal(data.source, 'verified_match_data');
      assert.equal(data.aiUsed, false);
      assert.match(data.answer, /45\/1/);
      assert.match(data.answer, /5\.0 ov/);
    });
  });

  it('rejects empty questions (400) and missing matches (404), and enforces 429 rate limit', async () => {
    const groq = new GroqClient({
      apiKey: undefined,
      baseUrl: 'https://api.groq.com/openai/v1',
      model: 'openai/gpt-oss-120b',
      timeoutMs: 5000,
    });
    const app = createApp({
      cricketDataService: makeStubCricketService('australia-vs-new-zealand'),
      matchAssistantService: new MatchAssistantService(groq),
      askRateLimiter: new InMemorySlidingWindowRateLimiter(2, 60_000),
      resolveAskDatabaseFacts: async () => null,
    });

    await withServer(app, async (base) => {
      const emptyRes = await fetch(`${base}/api/matches/australia-vs-new-zealand/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: '' }),
      });
      assert.equal(emptyRes.status, 400);

      const missingRes = await fetch(`${base}/api/matches/does-not-exist/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'Who is winning?' }),
      });
      assert.equal(missingRes.status, 404);

      // 3rd request in window should hit 429
      const limitedRes = await fetch(`${base}/api/matches/australia-vs-new-zealand/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'Score update please?' }),
      });
      assert.equal(limitedRes.status, 429);
    });
  });

  it('maps Groq 429 quota, timeout (504), auth (503), and empty response (502) cleanly', async () => {
    const originalFetch = globalThis.fetch;
    try {
      const groq = new GroqClient({
        apiKey: 'gsk-fake-test-key',
        baseUrl: 'https://api.groq.test/openai/v1',
        model: 'openai/gpt-oss-120b',
        timeoutMs: 50,
      });

      // 1. Confirmed RPD exhaustion (message AND remaining-requests=0 agree)
      let outboundCalls = 0;
      globalThis.fetch = (async () => {
        outboundCalls += 1;
        return new Response(
          JSON.stringify({
            error: {
              message: 'Rate limit reached on requests per day (RPD): Limit 100, Used 100.',
            },
          }),
          {
            status: 429,
            headers: {
              'retry-after': '240',
              'x-ratelimit-remaining-requests': '0',
            },
          }
        );
      }) as typeof fetch;
      await assert.rejects(
        () => groq.createChatCompletion({ messages: [{ role: 'user', content: 'hi' }] }),
        (err: unknown) =>
          err instanceof GroqApiError &&
          err.statusCode === 429 &&
          err.code === 'rpd_exhausted' &&
          /RPD/i.test(err.message) &&
          !/4 minute/i.test(err.message)
      );
      assert.equal(outboundCalls, 1, '429 must never trigger automatic retries');

      // 1a. Contradictory RPD message with remaining-requests=79 -> unknown_rate_limit
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            error: { message: 'Rate limit reached on requests per day (RPD).' },
          }),
          {
            status: 429,
            headers: { 'x-ratelimit-remaining-requests': '79' },
          }
        )) as typeof fetch;
      await assert.rejects(
        () => groq.createChatCompletion({ messages: [{ role: 'user', content: 'hi' }] }),
        (err: unknown) =>
          err instanceof GroqApiError &&
          err.statusCode === 429 &&
          err.code === 'unknown_rate_limit'
      );

      // 1b. Temporary RPM rate limit respects retry-after header
      outboundCalls = 0;
      globalThis.fetch = (async () => {
        outboundCalls += 1;
        return new Response(
          JSON.stringify({
            error: { message: 'Rate limit reached on requests per minute (RPM).' },
          }),
          { status: 429, headers: { 'retry-after': '12' } }
        );
      }) as typeof fetch;
      await assert.rejects(
        () => groq.createChatCompletion({ messages: [{ role: 'user', content: 'hi' }] }),
        (err: unknown) =>
          err instanceof GroqApiError &&
          err.statusCode === 429 &&
          err.code === 'rate_limited' &&
          err.retryAfter === '12' &&
          /12 seconds/i.test(err.message)
      );
      assert.equal(outboundCalls, 1);

      // 1c. Unknown 429 does not invent a reset time
      globalThis.fetch = (async () =>
        new Response('rate limited', { status: 429 })) as typeof fetch;
      await assert.rejects(
        () => groq.createChatCompletion({ messages: [{ role: 'user', content: 'hi' }] }),
        (err: unknown) =>
          err instanceof GroqApiError &&
          err.statusCode === 429 &&
          err.code === 'unknown_rate_limit' &&
          !/minute|second/i.test(err.message)
      );

      // 2. Auth 401 -> 503 without leaking key
      globalThis.fetch = (async () => new Response('invalid key', { status: 401 })) as typeof fetch;
      await assert.rejects(
        () => groq.createChatCompletion({ messages: [{ role: 'user', content: 'hi' }] }),
        (err: unknown) =>
          err instanceof GroqApiError &&
          err.statusCode === 503 &&
          !err.message.includes('gsk-fake-test-key')
      );

      // 3. Empty content -> 502
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: '   ' } }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      await assert.rejects(
        () => groq.createChatCompletion({ messages: [{ role: 'user', content: 'hi' }] }),
        (err: unknown) => err instanceof GroqApiError && err.statusCode === 502
      );

      // 4. Timeout -> 504
      globalThis.fetch = (async (_url, init) => {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 200);
          init?.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            const abortErr = new Error('aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        });
        return new Response('{}', { status: 200 });
      }) as typeof fetch;
      await assert.rejects(
        () => groq.createChatCompletion({ messages: [{ role: 'user', content: 'hi' }] }),
        (err: unknown) => err instanceof GroqApiError && err.statusCode === 504
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
