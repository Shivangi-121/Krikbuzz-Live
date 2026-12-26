import type http from 'http';
import { createAdapter } from '@socket.io/redis-adapter';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import type { ManagedRedisClient } from '../config/redis';
import type {
  LiveMatchesApiResponse,
  MatchDataSource,
} from '../modules/cricket-data/cricketData.types';

export interface SequencedRealtimeEvent<T = unknown> {
  seq: number;
  type: 'cricket:live_matches' | 'ball' | 'match:ball' | 'chat:message';
  matchSource: MatchDataSource;
  matchId?: string;
  timestamp: string;
  payload: T;
}

export type AuthoritativeReplayFn = (
  matchId: string,
  since: number,
  limit: number
) => Promise<SequencedRealtimeEvent[]>;

export interface SocketHubOptions {
  path?: string;
  redisPubClient?: ManagedRedisClient;
  redisSubClient?: ManagedRedisClient;
  replayBalls?: AuthoritativeReplayFn;
}

const MAX_REPLAY_BUFFER = 200;
const MAX_AUTHORITATIVE_REPLAY_LIMIT = 500;

/**
 * Pure sequence & replay buffer manager (unit-testable without a network socket).
 * Guarantees strictly increasing sequence numbers and ordered replay with no duplicates.
 *
 * Used for single-instance tests and live-match/chat events. For persisted ball events
 * across horizontally scaled instances, SocketHub prefers the authoritative PostgreSQL
 * replay loader (`options.replayBalls`).
 */
export class RealtimeEventBuffer {
  private seq = 0;
  private readonly buffer: SequencedRealtimeEvent[] = [];

  public get latestSeq(): number {
    return this.seq;
  }

  public append<T>(
    type: SequencedRealtimeEvent['type'],
    matchSource: MatchDataSource,
    payload: T,
    matchId?: string,
    explicitSeq?: number
  ): SequencedRealtimeEvent<T> {
    if (typeof explicitSeq === 'number' && Number.isInteger(explicitSeq) && explicitSeq > 0) {
      this.seq = Math.max(this.seq, explicitSeq);
    } else {
      this.seq += 1;
    }
    const seq =
      typeof explicitSeq === 'number' && Number.isInteger(explicitSeq) && explicitSeq > 0
        ? explicitSeq
        : this.seq;

    const event: SequencedRealtimeEvent<T> = {
      seq,
      type,
      matchSource,
      matchId,
      timestamp: new Date().toISOString(),
      payload,
    };

    this.buffer.push(event);
    if (this.buffer.length > MAX_REPLAY_BUFFER) {
      this.buffer.shift();
    }

    return event;
  }

  /**
   * Returns all buffered events with `seq > lastSeq` in strictly ascending order.
   */
  public replaySince(lastSeq: number): SequencedRealtimeEvent[] {
    const safeSince = Number.isFinite(lastSeq) && lastSeq >= 0 ? Math.floor(lastSeq) : 0;
    return this.buffer
      .filter((event) => event.seq > safeSince)
      .sort((a, b) => a.seq - b.seq);
  }
}

/**
 * Extracts an authoritative persisted ball sequence number when present on a payload.
 */
function extractPersistedBallSeq(payload: unknown): number | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined;
  const record = payload as { ball?: { seq?: unknown }; seq?: unknown };
  if (
    typeof record.ball === 'object' &&
    record.ball !== null &&
    typeof record.ball.seq === 'number' &&
    Number.isInteger(record.ball.seq) &&
    record.ball.seq > 0
  ) {
    return record.ball.seq;
  }
  if (typeof record.seq === 'number' && Number.isInteger(record.seq) && record.seq > 0) {
    return record.seq;
  }
  return undefined;
}

/**
 * Deduplicates and orders replay events by strictly ascending sequence number.
 */
export function mergeAndDedupeEvents(
  primary: SequencedRealtimeEvent[],
  secondary: SequencedRealtimeEvent[],
  since: number
): SequencedRealtimeEvent[] {
  const safeSince = Number.isFinite(since) && since >= 0 ? Math.floor(since) : 0;
  const byKey = new Map<string, SequencedRealtimeEvent>();

  for (const event of [...primary, ...secondary]) {
    if (event.seq <= safeSince) continue;
    const key = `${event.matchId ?? '*'}:${event.type}:${event.seq}`;
    if (!byKey.has(key)) {
      byKey.set(key, event);
    }
  }

  return [...byKey.values()].sort((a, b) => a.seq - b.seq);
}

/**
 * Socket.IO real-time broadcast hub for Krikbuzz Live.
 *
 * - Attaches `@socket.io/redis-adapter` when Redis pub/sub clients are provided so
 *   events emitted by one backend instance reach clients connected to any other instance.
 * - Uses PostgreSQL-backed authoritative replay (`replayBalls`) when configured so
 *   reconnecting clients recover every missed persisted ball regardless of target instance.
 * - Deduplicates replay vs live events so clients never observe duplicate or out-of-order seqs.
 * - Preserves `?matchId=<id>&since=<seq>` and `events:replay` contracts.
 */
export class SocketHub {
  private readonly io: SocketIOServer;
  private readonly eventBuffer = new RealtimeEventBuffer();
  private readonly replayBalls: AuthoritativeReplayFn | undefined;
  private readonly redisAdapterEnabled: boolean;

  constructor(
    httpServer: http.Server,
    allowedOrigins: string[],
    pathOrOptions: string | SocketHubOptions = '/socket.io'
  ) {
    const options: SocketHubOptions =
      typeof pathOrOptions === 'string' ? { path: pathOrOptions } : pathOrOptions;

    this.replayBalls = options.replayBalls;
    this.io = new SocketIOServer(httpServer, {
      path: options.path ?? '/socket.io',
      cors: {
        origin: allowedOrigins,
        credentials: true,
      },
    });

    if (options.redisPubClient && options.redisSubClient) {
      this.io.adapter(createAdapter(options.redisPubClient, options.redisSubClient));
      this.redisAdapterEnabled = true;
    } else {
      this.redisAdapterEnabled = false;
    }

    this.io.on('connection', (socket) => {
      const sentKeys = new Set<string>();
      const emitOnce = (event: SequencedRealtimeEvent): void => {
        const key = `${event.matchId ?? '*'}:${event.type}:${event.seq}`;
        if (sentKeys.has(key)) return;
        sentKeys.add(key);
        if (sentKeys.size > 2000) {
          const oldest = sentKeys.values().next().value;
          if (oldest) sentKeys.delete(oldest);
        }
        socket.emit(event.type, event);
      };

      // Auto-subscribe and auto-replay when client connects with ?matchId=<id>&since=<seq>
      const queryMatchId = socket.handshake.query.matchId;
      const querySince = socket.handshake.query.since;
      if (typeof queryMatchId === 'string' && queryMatchId.trim().length > 0) {
        const roomMatchId = queryMatchId.trim();
        void socket.join(`match:${roomMatchId}`);
        if (querySince !== undefined) {
          const parsedSince = Number(querySince);
          const safeSince = Number.isFinite(parsedSince) && parsedSince >= 0 ? Math.floor(parsedSince) : 0;
          void this.performReplay(socket, roomMatchId, safeSince, emitOnce);
        }
      }

      socket.on('match:subscribe', (matchId: unknown) => {
        if (typeof matchId === 'string' && matchId.trim().length > 0) {
          void socket.join(`match:${matchId.trim()}`);
        }
      });

      socket.on('match:unsubscribe', (matchId: unknown) => {
        if (typeof matchId === 'string' && matchId.trim().length > 0) {
          void socket.leave(`match:${matchId.trim()}`);
        }
      });

      socket.on('events:replay', (data: unknown) => {
        const lastSeq =
          typeof data === 'object' &&
          data !== null &&
          'lastSeq' in data &&
          typeof (data as { lastSeq?: unknown }).lastSeq === 'number'
            ? (data as { lastSeq: number }).lastSeq
            : 0;
        const matchId =
          typeof data === 'object' &&
          data !== null &&
          'matchId' in data &&
          typeof (data as { matchId?: unknown }).matchId === 'string'
            ? (data as { matchId: string }).matchId.trim()
            : undefined;

        void this.performReplay(socket, matchId, lastSeq, emitOnce);
      });
    });
  }

  private async performReplay(
    socket: Socket,
    matchId: string | undefined,
    since: number,
    emitOnce: (event: SequencedRealtimeEvent) => void
  ): Promise<void> {
    const safeSince = Number.isFinite(since) && since >= 0 ? Math.floor(since) : 0;
    const localMissed = this.eventBuffer
      .replaySince(safeSince)
      .filter((event) => !matchId || !event.matchId || event.matchId === matchId);

    let authoritativeMissed: SequencedRealtimeEvent[] = [];
    if (matchId && this.replayBalls) {
      try {
        authoritativeMissed = await this.replayBalls(
          matchId,
          safeSince,
          MAX_AUTHORITATIVE_REPLAY_LIMIT
        );
      } catch (err) {
        console.error(
          `[SocketHub] Authoritative replay failed for match "${matchId}":`,
          err instanceof Error ? err.message : String(err)
        );
      }
    }

    if (!socket.connected) return;

    const merged = mergeAndDedupeEvents(authoritativeMissed, localMissed, safeSince);
    for (const event of merged) {
      emitOnce(event);
    }
  }

  public get isRedisAdapterEnabled(): boolean {
    return this.redisAdapterEnabled;
  }

  public get latestSeq(): number {
    return this.eventBuffer.latestSeq;
  }

  public broadcastLiveMatches(response: LiveMatchesApiResponse): void {
    const event = this.eventBuffer.append(
      'cricket:live_matches',
      response.matchSource,
      response
    );
    this.io.emit('cricket:live_matches', event);
  }

  public broadcastDemoBall(matchId: string, payload: unknown): SequencedRealtimeEvent {
    const explicitSeq = extractPersistedBallSeq(payload);
    const event = this.eventBuffer.append(
      'ball',
      'DEMO_SIMULATOR',
      payload,
      matchId,
      explicitSeq
    );
    this.io.to(`match:${matchId}`).emit('ball', event);
    this.io.to(`match:${matchId}`).emit('match:ball', event);
    return event;
  }

  public broadcastChatMessage(matchId: string, payload: unknown): SequencedRealtimeEvent {
    const event = this.eventBuffer.append('chat:message', 'LIVE_PROVIDER', payload, matchId);
    this.io.to(`match:${matchId}`).emit('chat:message', event);
    return event;
  }

  public async close(): Promise<void> {
    await this.io.close();
  }
}
