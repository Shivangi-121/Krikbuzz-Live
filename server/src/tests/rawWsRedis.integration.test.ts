import assert from 'node:assert/strict';
import http from 'http';
import { describe, it } from 'node:test';
import dotenv from 'dotenv';
import { connectRedisBundle, sanitizeRedisError } from '../config/redis';
import { SocketHub, type SequencedRealtimeEvent } from '../websocket/socketHub';

dotenv.config();

const redisUrl = process.env.REDIS_URL?.trim();

describe('Raw /ws Cross-Instance Redis Pub/Sub Integration', () => {
  it('delivers ball events across two independent SocketHub instances via Redis', async () => {
    if (!redisUrl) {
      throw new Error('REDIS_URL is required in server/.env to run rawWsRedis.integration.test.ts');
    }

    let bundleA;
    let bundleB;
    try {
      bundleA = await connectRedisBundle(redisUrl, { label: 'rawWs-A', maxRetries: 2 });
      bundleB = await connectRedisBundle(redisUrl, { label: 'rawWs-B', maxRetries: 2 });
    } catch (err) {
      throw new Error(`Redis connection failed: ${sanitizeRedisError(err)}`);
    }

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

    await Promise.all([
      new Promise<void>((r) => serverA.listen(0, r)),
      new Promise<void>((r) => serverB.listen(0, r)),
    ]);

    const addrB = serverB.address();
    if (!addrB || typeof addrB === 'string') throw new Error('Failed to bind port');

    const matchId = `raw-ws-xinst-${Date.now()}`;
    const wsB = new WebSocket(`ws://127.0.0.1:${addrB.port}/ws?matchId=${matchId}&since=0`);
    const received: SequencedRealtimeEvent[] = [];

    try {
      await new Promise<void>((resolve, reject) => {
        wsB.addEventListener('open', () => resolve(), { once: true });
        wsB.addEventListener('error', (e) => reject(e), { once: true });
      });
      wsB.addEventListener('message', (ev) => {
        const parsed = JSON.parse(String(ev.data)) as SequencedRealtimeEvent;
        if (parsed.type === 'ball') received.push(parsed);
      });

      // Allow Redis subscription to propagate on Upstash
      await new Promise((r) => setTimeout(r, 200));

      // Publish from instance A, expect delivery on instance B raw /ws client
      hubA.broadcastDemoBall(matchId, { ball: { seq: 101, runs: 6 } });
      await new Promise((r) => setTimeout(r, 300));

      assert.equal(received.length, 1);
      assert.equal(received[0].type, 'ball');
      assert.equal(received[0].seq, 101);
      assert.equal(received[0].matchId, matchId);
    } finally {
      wsB.close();
      await hubA.close();
      await hubB.close();
      await Promise.all([
        new Promise<void>((r) => serverA.close(() => r())),
        new Promise<void>((r) => serverB.close(() => r())),
      ]);
      await bundleA.close();
      await bundleB.close();
    }
  });
});
