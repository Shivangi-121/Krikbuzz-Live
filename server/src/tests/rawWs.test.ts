import assert from 'node:assert/strict';
import http from 'http';
import { createRequire } from 'module';
import { describe, it } from 'node:test';
import { SocketHub, type SequencedRealtimeEvent } from '../websocket/socketHub';

const require = createRequire(import.meta.url);
const { io } = require('../../../client/node_modules/socket.io-client') as {
  io: (url: string, opts: Record<string, unknown>) => {
    on: (ev: string, fn: (...args: unknown[]) => void) => void;
    disconnect: () => void;
  };
};

async function startHub(
  replayBalls?: (matchId: string, since: number, limit: number) => Promise<SequencedRealtimeEvent[]>
): Promise<{
  server: http.Server;
  hub: SocketHub;
  wsUrl: string;
  httpUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer();
  const hub = new SocketHub(server, ['*'], { replayBalls });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral port');
  }
  return {
    server,
    hub,
    wsUrl: `ws://127.0.0.1:${addr.port}/ws`,
    httpUrl: `http://127.0.0.1:${addr.port}`,
    close: async () => {
      await hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function waitForOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', (err) => reject(err), { once: true });
  });
}

function waitForClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.addEventListener('close', (ev) => resolve({ code: ev.code, reason: ev.reason }), {
      once: true,
    });
  });
}

describe('Raw RFC-6455 /ws endpoint (coexisting with /socket.io)', () => {
  it('accepts /ws connections alongside /socket.io and delivers live ball events to both', async () => {
    const ctx = await startHub();
    try {
      const rawWs = new WebSocket(`${ctx.wsUrl}?matchId=demo&since=0`);
      const ioClient = io(ctx.httpUrl, {
        path: '/socket.io',
        transports: ['websocket'],
        query: { matchId: 'demo', since: '0' },
      });

      const rawEvents: SequencedRealtimeEvent[] = [];
      const ioEvents: SequencedRealtimeEvent[] = [];

      rawWs.addEventListener('message', (ev) => {
        rawEvents.push(JSON.parse(String(ev.data)) as SequencedRealtimeEvent);
      });
      ioClient.on('ball', (ev) => {
        ioEvents.push(ev as SequencedRealtimeEvent);
      });

      await Promise.all([
        waitForOpen(rawWs),
        new Promise<void>((resolve) => ioClient.on('connect', () => resolve())),
      ]);

      ctx.hub.broadcastDemoBall('demo', { ball: { seq: 1, runs: 4 } });
      ctx.hub.broadcastDemoBall('other-match', { ball: { seq: 1, runs: 6 } });

      await new Promise((r) => setTimeout(r, 100));

      assert.equal(rawEvents.length, 1);
      assert.equal(rawEvents[0].type, 'ball');
      assert.equal(rawEvents[0].seq, 1);
      assert.equal(rawEvents[0].matchId, 'demo');

      assert.equal(ioEvents.length, 1);
      assert.equal(ioEvents[0].type, 'ball');
      assert.equal(ioEvents[0].seq, 1);
      assert.equal(ioEvents[0].matchId, 'demo');

      rawWs.close();
      ioClient.disconnect();
      await new Promise((r) => setTimeout(r, 50));
      assert.equal(ctx.hub.rawClientCount, 0);
    } finally {
      await ctx.close();
    }
  });

  it('replays missed persisted balls strictly BEFORE live events arriving mid-replay', async () => {
    let releaseReplay!: () => void;
    const replayGate = new Promise<void>((resolve) => {
      releaseReplay = resolve;
    });

    const ctx = await startHub(async (matchId, since) => {
      await replayGate;
      const persisted: SequencedRealtimeEvent[] = [1, 2, 3]
        .filter((s) => s > since)
        .map((seq) => ({
          seq,
          type: 'ball',
          matchSource: 'DEMO_SIMULATOR',
          matchId,
          timestamp: new Date().toISOString(),
          payload: { ball: { seq } },
        }));
      return persisted;
    });

    try {
      const ws = new WebSocket(`${ctx.wsUrl}?matchId=demo&since=1`);
      const received: number[] = [];
      ws.addEventListener('message', (ev) => {
        const parsed = JSON.parse(String(ev.data)) as SequencedRealtimeEvent;
        if (parsed.type === 'ball') received.push(parsed.seq);
      });

      await waitForOpen(ws);
      await new Promise((r) => setTimeout(r, 30));

      // Push live events 3 (duplicate with DB replay), 4, and 5 WHILE replay is blocked
      ctx.hub.broadcastDemoBall('demo', { ball: { seq: 3 } });
      ctx.hub.broadcastDemoBall('demo', { ball: { seq: 4 } });
      ctx.hub.broadcastDemoBall('demo', { ball: { seq: 5 } });

      // Release DB replay
      releaseReplay();
      await new Promise((r) => setTimeout(r, 100));

      // Send live event 6 after replay finished
      ctx.hub.broadcastDemoBall('demo', { ball: { seq: 6 } });
      await new Promise((r) => setTimeout(r, 50));

      assert.deepEqual(received, [2, 3, 4, 5, 6]);
      ws.close();
    } finally {
      await ctx.close();
    }
  });

  it('recovers missed balls on reconnection with since= and rejects invalid parameters', async () => {
    const ctx = await startHub();
    try {
      const ws1 = new WebSocket(`${ctx.wsUrl}?matchId=demo&since=0`);
      const received: number[] = [];
      ws1.addEventListener('message', (ev) => {
        const parsed = JSON.parse(String(ev.data)) as SequencedRealtimeEvent;
        if (parsed.type === 'ball') received.push(parsed.seq);
      });
      await waitForOpen(ws1);

      ctx.hub.broadcastDemoBall('demo', { ball: { seq: 1 } });
      ctx.hub.broadcastDemoBall('demo', { ball: { seq: 2 } });
      await new Promise((r) => setTimeout(r, 50));
      ws1.close();
      await new Promise((r) => setTimeout(r, 50));

      // Emit while disconnected
      ctx.hub.broadcastDemoBall('demo', { ball: { seq: 3 } });
      ctx.hub.broadcastDemoBall('demo', { ball: { seq: 4 } });

      // Reconnect with since=2
      const ws2 = new WebSocket(`${ctx.wsUrl}?matchId=demo&since=2`);
      ws2.addEventListener('message', (ev) => {
        const parsed = JSON.parse(String(ev.data)) as SequencedRealtimeEvent;
        if (parsed.type === 'ball') received.push(parsed.seq);
      });
      await waitForOpen(ws2);
      await new Promise((r) => setTimeout(r, 100));

      assert.deepEqual(received, [1, 2, 3, 4]);
      ws2.close();

      // Invalid matchId -> 1008 close
      const badMatch = new WebSocket(`${ctx.wsUrl}?matchId=${encodeURIComponent('bad/room name!')}`);
      const badMatchClose = await waitForClose(badMatch);
      assert.equal(badMatchClose.code, 1008);

      // Invalid since -> 1008 close
      const badSince = new WebSocket(`${ctx.wsUrl}?matchId=demo&since=-5`);
      const badSinceClose = await waitForClose(badSince);
      assert.equal(badSinceClose.code, 1008);

      // Ping/pong and subscribe control messages
      const ctrl = new WebSocket(ctx.wsUrl);
      const ctrlMsgs: Array<{ type: string; seq?: number }> = [];
      ctrl.addEventListener('message', (ev) => {
        ctrlMsgs.push(JSON.parse(String(ev.data)) as { type: string; seq?: number });
      });
      await waitForOpen(ctrl);
      ctrl.send(JSON.stringify({ type: 'ping' }));
      ctrl.send('not-valid-json');
      ctrl.send(JSON.stringify({ type: 'subscribe', matchId: 'demo', since: 3 }));
      await new Promise((r) => setTimeout(r, 100));

      assert.ok(ctrlMsgs.some((m) => m.type === 'pong'));
      assert.ok(ctrlMsgs.some((m) => m.type === 'error'));
      assert.deepEqual(
        ctrlMsgs.filter((m) => m.type === 'ball').map((m) => m.seq),
        [4]
      );
      ctrl.close();
      await new Promise((r) => setTimeout(r, 50));
      assert.equal(ctx.hub.rawClientCount, 0);
    } finally {
      await ctx.close();
    }
  });
});
