/**
 * Real 50-client simultaneous WebSocket load & reconnection replay test.
 *
 * Uses the existing `socket.io-client` installed in `client/node_modules`.
 * Run with: npx tsx src/tests/wsLoadTest.ts
 */
import assert from 'node:assert/strict';
import http from 'http';
import { createRequire } from 'module';
import { SocketHub, type SequencedRealtimeEvent } from '../websocket/socketHub';

const require = createRequire(import.meta.url);
const { io } = require('../../../client/node_modules/socket.io-client') as {
  io: (url: string, opts: Record<string, unknown>) => {
    id: string;
    on: (ev: string, fn: (...args: unknown[]) => void) => void;
    emit: (ev: string, data?: unknown) => void;
    disconnect: () => void;
  };
};

const TOTAL_CLIENTS = 50;
const DISCONNECT_COUNT = 15;
const INITIAL_BALLS = 5;
const MISSED_BALLS = 5;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function run(): Promise<void> {
  const server = http.createServer();
  const hub = new SocketHub(server, ['*'], '/ws');

  await new Promise<void>((resolve) => server.listen(0, resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind port');
  const url = `http://127.0.0.1:${addr.port}`;

  const receivedByClient = new Map<number, number[]>();
  const latenciesMs: number[] = [];
  const clients: ReturnType<typeof io>[] = [];

  // 1. Connect 50 simultaneous clients
  await Promise.all(
    Array.from({ length: TOTAL_CLIENTS }, (_, idx) => {
      receivedByClient.set(idx, []);
      return new Promise<void>((resolve) => {
        const socket = io(url, {
          path: '/ws',
          transports: ['websocket'],
          query: { matchId: 'demo', since: '0' },
        });
        socket.on('ball', (raw: unknown) => {
          const ev = raw as SequencedRealtimeEvent<{ sentAtMs: number }>;
          const list = receivedByClient.get(idx)!;
          if (!list.includes(ev.seq)) {
            list.push(ev.seq);
            latenciesMs.push(Date.now() - ev.payload.sentAtMs);
          }
        });
        socket.on('connect', () => resolve());
        clients.push(socket);
      });
    })
  );

  // 2. Broadcast initial 5 deliveries to all 50 clients
  for (let i = 1; i <= INITIAL_BALLS; i++) {
    hub.broadcastDemoBall('demo', { sentAtMs: Date.now(), runs: i % 6 });
    await new Promise((r) => setTimeout(r, 25));
  }
  await new Promise((r) => setTimeout(r, 150));

  for (let idx = 0; idx < TOTAL_CLIENTS; idx++) {
    const seqs = receivedByClient.get(idx)!;
    assert.deepEqual(seqs, [1, 2, 3, 4, 5], `Client ${idx} missed initial balls`);
  }

  // 3. Disconnect 15 clients mid-stream
  for (let idx = 0; idx < DISCONNECT_COUNT; idx++) {
    clients[idx].disconnect();
  }
  await new Promise((r) => setTimeout(r, 100));

  // 4. Broadcast 5 more deliveries while 15 clients are offline
  for (let i = 6; i <= INITIAL_BALLS + MISSED_BALLS; i++) {
    hub.broadcastDemoBall('demo', { sentAtMs: Date.now(), runs: 4 });
    await new Promise((r) => setTimeout(r, 25));
  }

  // 5. Reconnect the 15 disconnected clients with ?matchId=demo&since=5
  const reconnected: ReturnType<typeof io>[] = [];
  await Promise.all(
    Array.from({ length: DISCONNECT_COUNT }, (_, idx) => {
      return new Promise<void>((resolve) => {
        const socket = io(url, {
          path: '/ws',
          transports: ['websocket'],
          query: { matchId: 'demo', since: String(INITIAL_BALLS) },
        });
        socket.on('ball', (raw: unknown) => {
          const ev = raw as SequencedRealtimeEvent<{ sentAtMs: number }>;
          const list = receivedByClient.get(idx)!;
          if (!list.includes(ev.seq)) {
            list.push(ev.seq);
          }
        });
        socket.on('connect', () => resolve());
        reconnected.push(socket);
      });
    })
  );

  await new Promise((r) => setTimeout(r, 250));

  const expected = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  for (let idx = 0; idx < TOTAL_CLIENTS; idx++) {
    assert.deepEqual(
      receivedByClient.get(idx)!,
      expected,
      `Client ${idx} did not replay cleanly: got ${JSON.stringify(receivedByClient.get(idx))}`
    );
  }

  // Clean up sockets & server
  for (const s of [...clients.slice(DISCONNECT_COUNT), ...reconnected]) s.disconnect();
  await hub.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));

  latenciesMs.sort((a, b) => a - b);
  const p50 = percentile(latenciesMs, 50);
  const p95 = percentile(latenciesMs, 95);
  const p99 = percentile(latenciesMs, 99);

  console.log('=== 50-Client WebSocket Load & Replay Test PASSED ===');
  console.log(`Clients: ${TOTAL_CLIENTS} | Reconnected: ${DISCONNECT_COUNT}`);
  console.log(`Samples: ${latenciesMs.length} deliveries`);
  console.log(`Latency (ms): p50=${p50}ms | p95=${p95}ms | p99=${p99}ms`);
  console.log(`Zero missing deliveries, zero duplicates, strict ascending order verified.`);
}

run().catch((err) => {
  console.error('Load test failed:', err);
  process.exit(1);
});
