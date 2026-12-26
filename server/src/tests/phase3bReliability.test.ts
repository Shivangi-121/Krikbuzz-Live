import assert from 'node:assert/strict';
import http from 'http';
import { createRequire } from 'module';
import { describe, it } from 'node:test';
import { createApp } from '../app';
import { createGracefulShutdown } from '../utils/shutdown';
import {
  isValidMatchId,
  SocketHub,
  SocketReplayBuffer,
  type SequencedRealtimeEvent,
} from '../websocket/socketHub';

interface ClientSocket {
  once: (ev: string, fn: (...args: unknown[]) => void) => void;
  on: (ev: string, fn: (...args: unknown[]) => void) => void;
  emit: (ev: string, data?: unknown) => void;
  close: () => void;
}

const require = createRequire(import.meta.url);
const { io: createClientSocket } = require('../../../client/node_modules/socket.io-client') as {
  io: (url: string, opts: Record<string, unknown>) => ClientSocket;
};

describe('Phase 3B — WebSocket Replay Ordering & Safeguards', () => {
  it('validates match IDs strictly and rejects malformed/oversized IDs', () => {
    assert.equal(isValidMatchId('demo'), true);
    assert.equal(isValidMatchId('sportscore:12345_abc-1.0'), true);
    assert.equal(isValidMatchId(''), false);
    assert.equal(isValidMatchId('   '), false);
    assert.equal(isValidMatchId('../evil'), false);
    assert.equal(isValidMatchId('a'.repeat(129)), false);
    assert.equal(isValidMatchId(123), false);
  });

  it('SocketReplayBuffer caps buffer growth and flags overflow cleanly', () => {
    const buf = new SocketReplayBuffer(3);
    buf.begin();
    for (let seq = 1; seq <= 5; seq++) {
      buf.push({
        seq,
        type: 'ball',
        matchSource: 'DEMO_SIMULATOR',
        matchId: 'demo',
        timestamp: new Date().toISOString(),
        payload: { seq },
      });
    }
    const { events, overflowed } = buf.finish([], [], 0);
    assert.equal(overflowed, true);
    assert.deepEqual(
      events.map((e) => e.seq),
      [3, 4, 5]
    );
  });

  it('delivers delayed replay + live mid-replay events strictly in ascending order with no duplicates', async () => {
    const server = http.createServer();
    let releaseReplay!: () => void;
    const replayGate = new Promise<void>((resolve) => {
      releaseReplay = resolve;
    });

    const hub = new SocketHub(server, ['*'], {
      replayBalls: async (matchId, since) => {
        await replayGate;
        return [1, 2, 3, 4]
          .filter((seq) => seq > since)
          .map((seq) => ({
            seq,
            type: 'ball' as const,
            matchSource: 'DEMO_SIMULATOR' as const,
            matchId,
            timestamp: new Date().toISOString(),
            payload: { ball: { seq } },
          }));
      },
    });

    await new Promise<void>((r) => server.listen(0, r));
    const port = (server.address() as { port: number }).port;

    const received: number[] = [];
    const client = createClientSocket(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      query: { matchId: 'demo', since: '1' },
    });

    try {
      await new Promise<void>((resolve, reject) => {
        client.once('connect', resolve);
        client.once('connect_error', reject);
      });
      client.on('ball', (evt: unknown) => received.push((evt as SequencedRealtimeEvent).seq));

      // Wait briefly so replay is actively blocked on replayGate.
      await new Promise((r) => setTimeout(r, 40));

      // Broadcast live events 4 (duplicate of replay) and 5 WHILE replay is still pending!
      hub.broadcastDemoBall('demo', { ball: { seq: 4 } });
      hub.broadcastDemoBall('demo', { ball: { seq: 5 } });

      // Release delayed PostgreSQL replay.
      releaseReplay();
      await new Promise((r) => setTimeout(r, 120));

      assert.deepEqual(received, [2, 3, 4, 5]);
    } finally {
      client.close();
      await hub.close();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('enforces room subscription limit and rejects invalid match ID subscriptions', async () => {
    const server = http.createServer();
    const hub = new SocketHub(server, ['*'], { maxRoomsPerSocket: 2 });
    await new Promise<void>((r) => server.listen(0, r));
    const port = (server.address() as { port: number }).port;

    const errors: string[] = [];
    const client = createClientSocket(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
    });

    try {
      await new Promise<void>((resolve, reject) => {
        client.once('connect', resolve);
        client.once('connect_error', reject);
      });
      client.on('error:subscription', (err: unknown) => {
        errors.push((err as { message: string }).message);
      });

      client.emit('match:subscribe', '../bad');
      client.emit('match:subscribe', 'match-1');
      client.emit('match:subscribe', 'match-2');
      client.emit('match:subscribe', 'match-3'); // exceeds limit 2

      await new Promise((r) => setTimeout(r, 100));
      assert.equal(errors.length, 2);
      assert.ok(errors[0].includes('Invalid match ID'));
      assert.ok(errors[1].includes('limit exceeded'));
    } finally {
      client.close();
      await hub.close();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

describe('Phase 3B — Readiness (/api/ready) & Health (/api/health)', () => {
  it('keeps /api/health returning 200 { status: "ok" } and reports /api/ready 200 / 503 accurately', async () => {
    let dbOk = true;
    let redisOk = true;
    const app = createApp({
      readinessCheck: async () => ({
        ready: dbOk && redisOk,
        checks: {
          database: dbOk ? 'ok' : 'unavailable',
          redis: redisOk ? 'ok' : 'unavailable',
        },
      }),
    });
    const server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, r));
    const port = (server.address() as { port: number }).port;

    try {
      const health = await fetch(`http://127.0.0.1:${port}/api/health`);
      assert.equal(health.status, 200);
      assert.deepEqual(await health.json(), { status: 'ok' });

      const ready = await fetch(`http://127.0.0.1:${port}/api/ready`);
      assert.equal(ready.status, 200);

      // Database down -> 503
      dbOk = false;
      const dbDown = await fetch(`http://127.0.0.1:${port}/api/ready`);
      assert.equal(dbDown.status, 503);

      // Redis down -> 503
      dbOk = true;
      redisOk = false;
      const redisDown = await fetch(`http://127.0.0.1:${port}/api/ready`);
      assert.equal(redisDown.status, 503);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

describe('Phase 3B — Graceful Shutdown Deadline & Idempotency', () => {
  it('runs cleanup once on repeated signals and exits 0 within deadline', async () => {
    let cleanupCount = 0;
    let exitCode: number | null = null;
    const shutdown = createGracefulShutdown({
      timeoutMs: 2000,
      onExit: (code) => {
        exitCode = code;
      },
      steps: [
        {
          name: 'step-1',
          run: async () => {
            cleanupCount++;
            await new Promise((r) => setTimeout(r, 20));
          },
        },
      ],
    });

    await Promise.all([shutdown('SIGINT'), shutdown('SIGTERM')]);
    assert.equal(cleanupCount, 1);
    assert.equal(exitCode, 0);
  });

  it('forces exit code 1 when cleanup exceeds deadline', async () => {
    let exitCode: number | null = null;
    const shutdown = createGracefulShutdown({
      timeoutMs: 50,
      onExit: (code) => {
        exitCode = code;
      },
      steps: [
        {
          name: 'hung-step',
          run: async () => {
            await new Promise((r) => setTimeout(r, 250));
          },
        },
      ],
    });

    void shutdown('SIGTERM');
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(exitCode, 1);
  });
});
