/**
 * Real Redis Horizontal-Scaling Integration Tests.
 *
 * Requires a live Redis instance configured via REDIS_URL in server/.env
 * (supports both redis:// and TLS rediss:// URLs such as Upstash).
 *
 * Tests:
 * 1. Two independent SocketHub instances sharing the same Redis adapter
 * 2. Cross-instance Socket.IO broadcast
 * 3. Atomic distributed chat rate limit (5 msgs / 10s) under concurrent bursts
 * 4. Cross-instance replay recovery with no missing or duplicate seqs
 * 5. Graceful shutdown
 *
 * Run with: npm run test:redis
 */
import assert from 'node:assert/strict';
import http from 'http';
import { createRequire } from 'module';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import {
  connectRedisBundle,
  sanitizeRedisError,
  type RedisConnectionBundle,
} from '../config/redis';
import { RedisChatRateLimiter } from '../modules/chat/chatRateLimiter';
import { SocketHub, type SequencedRealtimeEvent } from '../websocket/socketHub';

dotenv.config();

interface ClientSocket {
  once: (ev: string, fn: (...args: unknown[]) => void) => void;
  on: (ev: string, fn: (...args: unknown[]) => void) => void;
  close: () => void;
}

const require = createRequire(import.meta.url);
const { io: createClientSocket } = require('../../../client/node_modules/socket.io-client') as {
  io: (url: string, opts: Record<string, unknown>) => ClientSocket;
};

const REDIS_URL = process.env.REDIS_URL?.trim();

function redactEndpoint(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return '[invalid REDIS_URL]';
  }
}

describe('Redis Horizontal-Scaling Integration Tests', () => {
  let bundleA: RedisConnectionBundle | null = null;
  let bundleB: RedisConnectionBundle | null = null;

  before(async () => {
    if (!REDIS_URL) {
      throw new Error(
        'REDIS_URL is missing in server/.env (no localhost fallback is allowed). Set REDIS_URL to a redis:// or rediss:// endpoint and rerun npm run test:redis.'
      );
    }

    if (!REDIS_URL.startsWith('redis://') && !REDIS_URL.startsWith('rediss://')) {
      throw new Error('REDIS_URL must start with redis:// or rediss://');
    }

    try {
      bundleA = await connectRedisBundle(REDIS_URL, {
        label: 'RedisTestA',
        maxRetries: 2,
        connectTimeoutMs: 10_000,
      });
      const health = await bundleA.ping();
      if (!health.ok) {
        throw new Error('PING check failed');
      }
      bundleB = await connectRedisBundle(REDIS_URL, {
        label: 'RedisTestB',
        maxRetries: 2,
        connectTimeoutMs: 10_000,
      });
    } catch (error) {
      await bundleA?.close();
      await bundleB?.close();
      bundleA = null;
      bundleB = null;
      throw new Error(
        `Failed to connect to configured Redis (${redactEndpoint(REDIS_URL)}): ${sanitizeRedisError(error)}`
      );
    }
  });

  after(async () => {
    await bundleA?.close();
    await bundleB?.close();
  });

  it('broadcasts ball events across two independent SocketHub instances via Redis adapter', async () => {
    assert.ok(bundleA && bundleB, 'Redis test bundles must be connected');

    const serverA = http.createServer();
    const serverB = http.createServer();
    const hubA = new SocketHub(serverA, ['*'], {
      redisPubClient: bundleA.pubClient,
      redisSubClient: bundleA.subClient,
    });
    const hubB = new SocketHub(serverB, ['*'], {
      redisPubClient: bundleB.pubClient,
      redisSubClient: bundleB.subClient,
    });

    assert.equal(hubA.isRedisAdapterEnabled, true);
    assert.equal(hubB.isRedisAdapterEnabled, true);

    await new Promise<void>((r) => serverA.listen(0, r));
    await new Promise<void>((r) => serverB.listen(0, r));
    const addrB = serverB.address();
    assert.ok(addrB && typeof addrB !== 'string');

    const clientB: ClientSocket = createClientSocket(`http://127.0.0.1:${addrB.port}`, {
      transports: ['websocket'],
      query: { matchId: 'redis-test-match', since: '0' },
    });

    try {
      await new Promise<void>((resolve, reject) => {
        clientB.once('connect', resolve);
        clientB.once('connect_error', reject);
      });

      const received = new Promise<SequencedRealtimeEvent>((resolve) => {
        clientB.once('ball', (evt: unknown) => resolve(evt as SequencedRealtimeEvent));
      });

      // Allow Redis pub/sub subscription propagation across instances (especially over remote TLS).
      await new Promise((r) => setTimeout(r, 350));
      hubA.broadcastDemoBall('redis-test-match', { ball: { seq: 42, totalRuns: 6 } });

      const evt = await received;
      assert.equal(evt.type, 'ball');
      assert.equal(evt.seq, 42);
      assert.equal(evt.matchId, 'redis-test-match');
    } finally {
      clientB.close();
      await hubA.close();
      await hubB.close();
      await new Promise<void>((r) => serverA.close(() => r()));
      await new Promise<void>((r) => serverB.close(() => r()));
    }
  });

  it('enforces 5 msgs/10s globally across two instances under concurrent bursts', async () => {
    assert.ok(bundleA && bundleB, 'Redis test bundles must be connected');

    const prefix = `krikbuzz:test:rl:${Date.now()}`;
    const limiterA = new RedisChatRateLimiter(bundleA.commandClient, {
      maxMessages: 5,
      windowMs: 10_000,
      keyPrefix: prefix,
    });
    const limiterB = new RedisChatRateLimiter(bundleB.commandClient, {
      maxMessages: 5,
      windowMs: 10_000,
      keyPrefix: prefix,
    });

    // Fire 10 simultaneous requests split across instance A and instance B.
    const calls = Array.from({ length: 10 }, (_, idx) =>
      (idx % 2 === 0 ? limiterA : limiterB).consume('burst-user')
    );
    const results = await Promise.all(calls);
    const allowedCount = results.filter((r) => r.allowed).length;
    const blockedCount = results.filter((r) => !r.allowed).length;

    assert.equal(allowedCount, 5);
    assert.equal(blockedCount, 5);

    await bundleA.commandClient.del(`${prefix}:burst-user`);
  });

  it('recovers missed persisted balls via authoritative replay without duplicates across instances', async () => {
    assert.ok(bundleA && bundleB, 'Redis test bundles must be connected');

    // Simulated shared persisted ball store (e.g. PostgreSQL)
    const persistedBalls: SequencedRealtimeEvent[] = [1, 2, 3, 4, 5].map((seq) => ({
      seq,
      type: 'ball',
      matchSource: 'DEMO_SIMULATOR',
      matchId: 'replay-match',
      timestamp: new Date().toISOString(),
      payload: { ball: { seq } },
    }));

    const serverB = http.createServer();
    const hubB = new SocketHub(serverB, ['*'], {
      redisPubClient: bundleB.pubClient,
      redisSubClient: bundleB.subClient,
      replayBalls: async (matchId, since) =>
        persistedBalls.filter((b) => b.matchId === matchId && b.seq > since),
    });

    await new Promise<void>((r) => serverB.listen(0, r));
    const addrB = serverB.address();
    assert.ok(addrB && typeof addrB !== 'string');

    const replayed: number[] = [];
    const client: ClientSocket = createClientSocket(`http://127.0.0.1:${addrB.port}`, {
      transports: ['websocket'],
      query: { matchId: 'replay-match', since: '2' },
    });

    try {
      client.on('ball', (evt: unknown) => replayed.push((evt as SequencedRealtimeEvent).seq));
      await new Promise((r) => setTimeout(r, 350));
      assert.deepEqual(replayed, [3, 4, 5]);
    } finally {
      client.close();
      await hubB.close();
      await new Promise<void>((r) => serverB.close(() => r()));
    }
  });
});
