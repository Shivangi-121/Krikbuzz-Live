import assert from 'node:assert/strict';
import http from 'http';
import { describe, it } from 'node:test';
import { sanitizeRedisError } from '../config/redis';
import { AppError } from '../middleware/errorHandler';
import { ChatService } from '../modules/chat/chat.service';
import { InMemoryChatRateLimiter } from '../modules/chat/chatRateLimiter';
import {
  mergeAndDedupeEvents,
  RealtimeEventBuffer,
  SocketHub,
  type SequencedRealtimeEvent,
} from '../websocket/socketHub';

describe('Redis horizontal-scaling unit tests', () => {
  it('sanitizeRedisError strips credentials from redis:// and rediss:// URLs', () => {
    const raw = new Error('Connection failed to redis://admin:s3cr3t@redis.internal:6379');
    const clean = sanitizeRedisError(raw);
    assert.equal(clean.includes('s3cr3t'), false);
    assert.equal(clean.includes('admin'), false);
    assert.ok(clean.includes('redis://[redacted]@redis.internal:6379'));

    const tlsRaw = 'TLS error rediss://default:topSecretPass@upstash.io:6379';
    assert.equal(sanitizeRedisError(tlsRaw).includes('topSecretPass'), false);
  });

  it('InMemoryChatRateLimiter enforces exactly 5 messages per 10 seconds per user', async () => {
    const limiter = new InMemoryChatRateLimiter(5, 10_000);
    for (let i = 1; i <= 5; i++) {
      const r = await limiter.consume('user-1');
      assert.equal(r.allowed, true);
      assert.equal(r.remaining, 5 - i);
    }
    const sixth = await limiter.consume('user-1');
    assert.equal(sixth.allowed, false);
    assert.equal(sixth.remaining, 0);
    assert.ok(sixth.retryAfterMs > 0);

    // Separate user is unaffected
    const other = await limiter.consume('user-2');
    assert.equal(other.allowed, true);
  });

  it('does NOT count moderation-rejected messages toward the rate limit', async () => {
    const chatService = new ChatService({
      rateLimiter: new InMemoryChatRateLimiter(5, 10_000),
    });

    // Reject 3 abusive messages first
    for (let i = 0; i < 3; i++) {
      await assert.rejects(
        () =>
          chatService.postMessage({
            matchId: 'demo',
            userId: 'fan-clean',
            userName: 'Fan',
            text: 'you are a fucking bastard',
          }),
        (err: unknown) => err instanceof AppError && err.statusCode === 422
      );
    }

    // All 5 legitimate messages must still be allowed
    for (let i = 1; i <= 5; i++) {
      const msg = await chatService.postMessage({
        matchId: 'demo',
        userId: 'fan-clean',
        userName: 'Fan',
        text: `Clean cheer ${i}`,
      });
      assert.equal(msg.moderationStatus, 'APPROVED');
    }

    // 6th clean message hits 429
    await assert.rejects(
      () =>
        chatService.postMessage({
          matchId: 'demo',
          userId: 'fan-clean',
          userName: 'Fan',
          text: 'One too many',
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 429
    );
  });

  it('mergeAndDedupeEvents merges authoritative and local events without duplicates', () => {
    const make = (seq: number, source: 'DEMO_SIMULATOR' | 'LIVE_PROVIDER'): SequencedRealtimeEvent => ({
      seq,
      type: 'ball',
      matchSource: source,
      matchId: 'demo',
      timestamp: new Date().toISOString(),
      payload: { seq },
    });

    const authoritative = [make(1, 'DEMO_SIMULATOR'), make(2, 'DEMO_SIMULATOR'), make(3, 'DEMO_SIMULATOR')];
    const local = [make(3, 'DEMO_SIMULATOR'), make(4, 'DEMO_SIMULATOR')];

    const merged = mergeAndDedupeEvents(authoritative, local, 1);
    assert.deepEqual(
      merged.map((e) => e.seq),
      [2, 3, 4]
    );
  });

  it('RealtimeEventBuffer respects authoritative persisted explicitSeq', () => {
    const buffer = new RealtimeEventBuffer();
    const e1 = buffer.append('ball', 'DEMO_SIMULATOR', { runs: 4 }, 'demo', 10);
    const e2 = buffer.append('ball', 'DEMO_SIMULATOR', { runs: 6 }, 'demo', 11);
    assert.equal(e1.seq, 10);
    assert.equal(e2.seq, 11);
    assert.equal(buffer.latestSeq, 11);
  });

  it('SocketHub disables Redis adapter cleanly when no Redis clients are passed', async () => {
    const server = http.createServer();
    const hub = new SocketHub(server, ['http://localhost:5173']);
    assert.equal(hub.isRedisAdapterEnabled, false);
    await hub.close();
  });
});
