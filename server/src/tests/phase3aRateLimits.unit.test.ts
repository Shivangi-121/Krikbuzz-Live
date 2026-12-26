import assert from 'node:assert/strict';
import http from 'http';
import { describe, it } from 'node:test';
import express from 'express';
import type { ManagedRedisClient } from '../config/redis';
import { AppError, buildErrorResponse } from '../middleware/errorHandler';
import type { GroqClient } from '../modules/ai/groq.client';
import { ChatService } from '../modules/chat/chat.service';
import {
  InMemoryChatRateLimiter,
} from '../modules/chat/chatRateLimiter';
import {
  InMemorySlidingWindowRateLimiter,
  RedisSlidingWindowRateLimiter,
  createRateLimitMiddleware,
} from '../utils/rateLimiter';

describe('Phase 3A — API Abuse Protection & AI Cost Controls (unit)', () => {
  it('chat pre-moderation cap blocks excess requests BEFORE invoking Groq', async () => {
    let groqCalls = 0;
    const mockGroq = {
      isConfigured: () => true,
      createChatCompletion: async () => {
        groqCalls++;
        return 'BLOCK';
      },
    } as unknown as GroqClient;

    const chatService = new ChatService({
      preModerationLimiter: new InMemorySlidingWindowRateLimiter(3, 10_000),
      rateLimiter: new InMemoryChatRateLimiter(5, 10_000),
      groq: mockGroq,
    });

    // First 3 attempts reach Groq and are blocked with 422.
    for (let i = 0; i < 3; i++) {
      await assert.rejects(
        () =>
          chatService.postMessage({
            matchId: 'demo',
            userId: 'spammer',
            userName: 'Spammer',
            text: `borderline message ${i}`,
          }),
        (err: unknown) => err instanceof AppError && err.statusCode === 422
      );
    }
    assert.equal(groqCalls, 3);

    // 4th attempt MUST hit 429 pre-moderation cap without calling Groq!
    await assert.rejects(
      () =>
        chatService.postMessage({
          matchId: 'demo',
          userId: 'spammer',
          userName: 'Spammer',
          text: 'one more',
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 429
    );
    assert.equal(groqCalls, 3);
  });

  it('rejected moderation messages do not consume the 5/10s accepted-message quota', async () => {
    const chatService = new ChatService({
      preModerationLimiter: new InMemorySlidingWindowRateLimiter(15, 10_000),
      rateLimiter: new InMemoryChatRateLimiter(5, 10_000),
    });

    for (let i = 0; i < 3; i++) {
      await assert.rejects(
        () =>
          chatService.postMessage({
            matchId: 'demo',
            userId: 'fan-1',
            userName: 'Fan',
            text: 'you are a fucking bastard',
          }),
        (err: unknown) => err instanceof AppError && err.statusCode === 422
      );
    }

    for (let i = 1; i <= 5; i++) {
      const saved = await chatService.postMessage({
        matchId: 'demo',
        userId: 'fan-1',
        userName: 'Fan',
        text: `Clean cheer ${i}`,
      });
      assert.equal(saved.moderationStatus, 'APPROVED');
    }

    await assert.rejects(
      () =>
        chatService.postMessage({
          matchId: 'demo',
          userId: 'fan-1',
          userName: 'Fan',
          text: 'Sixth clean message',
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 429
    );
  });

  it('ignores spoofed X-Forwarded-For headers when trust proxy is disabled', async () => {
    const app = express();
    app.set('trust proxy', false);
    const limiter = new InMemorySlidingWindowRateLimiter(2, 60_000);
    app.get(
      '/test',
      createRateLimitMiddleware(limiter, { errorMessage: 'Rate limited' }),
      (_req, res) => res.status(200).json({ ok: true })
    );
    app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      const { statusCode, body } = buildErrorResponse(err, 'production');
      res.status(statusCode).json(body);
    });

    const server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, r));
    const port = (server.address() as { port: number }).port;

    try {
      const r1 = await fetch(`http://127.0.0.1:${port}/test`, {
        headers: { 'x-forwarded-for': '1.2.3.4' },
      });
      const r2 = await fetch(`http://127.0.0.1:${port}/test`, {
        headers: { 'x-forwarded-for': '5.6.7.8' },
      });
      const r3 = await fetch(`http://127.0.0.1:${port}/test`, {
        headers: { 'x-forwarded-for': '9.9.9.9' },
      });

      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      // Spoofed header MUST NOT bypass limit!
      assert.equal(r3.status, 429);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('RedisSlidingWindowRateLimiter fails closed with HTTP 503 when Redis is unavailable', async () => {
    const brokenRedis = {
      eval: async () => {
        throw new Error('Redis connection refused');
      },
    } as unknown as ManagedRedisClient;

    const limiter = new RedisSlidingWindowRateLimiter(brokenRedis, {
      keyPrefix: 'krikbuzz:test:failclosed',
      maxRequests: 5,
      windowMs: 10_000,
      failClosed: true,
    });

    await assert.rejects(
      () => limiter.consume('user-1'),
      (err: unknown) => err instanceof AppError && err.statusCode === 503
    );
  });
});
