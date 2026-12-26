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
  maxRoomsPerSocket?: number;
  maxReplayBuffer?: number;
}

export const MAX_ROOMS_PER_SOCKET = 20;
export const MAX_REPLAY_LIVE_BUFFER = 500;
export const MAX_HTTP_BUFFER_SIZE = 64 * 1024; // 64 KB
const MAX_REPLAY_BUFFER = 200;
const MAX_AUTHORITATIVE_REPLAY_LIMIT = 500;
const MATCH_ID_PATTERN = /^[a-zA-Z0-9._:-]{1,128}$/;

/**
 * Validates Socket.IO match IDs safely to prevent malformed or oversized room names.
 */
export function isValidMatchId(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.length > 0 && MATCH_ID_PATTERN.test(trimmed);
}

/**
 * Pure sequence & replay buffer manager (unit-testable without a network socket).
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

  public replaySince(lastSeq: number): SequencedRealtimeEvent[] {
    const safeSince = Number.isFinite(lastSeq) && lastSeq >= 0 ? Math.floor(lastSeq) : 0;
    return this.buffer
      .filter((event) => event.seq > safeSince)
      .sort((a, b) => a.seq - b.seq);
  }
}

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
 * Deduplicates and orders events by strictly ascending sequence number.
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
 * Bounded per-socket buffer used while async PostgreSQL replay is in flight.
 * Ensures live events arriving mid-replay never overtake replayed events.
 */
export class SocketReplayBuffer {
  private replaying = false;
  private overflowed = false;
  private readonly pending: SequencedRealtimeEvent[] = [];
  private readonly maxBuffer: number;

  constructor(maxBuffer = MAX_REPLAY_LIVE_BUFFER) {
    this.maxBuffer = maxBuffer;
  }

  public get isReplaying(): boolean {
    return this.replaying;
  }

  public get hasOverflowed(): boolean {
    return this.overflowed;
  }

  public get size(): number {
    return this.pending.length;
  }

  public begin(): void {
    this.replaying = true;
    this.overflowed = false;
    this.pending.length = 0;
  }

  public push(event: SequencedRealtimeEvent): void {
    if (!this.replaying) return;
    if (this.pending.length >= this.maxBuffer) {
      this.pending.shift();
      this.overflowed = true;
    }
    this.pending.push(event);
  }

  public finish(
    authoritative: SequencedRealtimeEvent[],
    local: SequencedRealtimeEvent[],
    since: number
  ): { events: SequencedRealtimeEvent[]; overflowed: boolean } {
    const merged = mergeAndDedupeEvents(
      authoritative,
      [...local, ...this.pending],
      since
    );
    const overflowed = this.overflowed;
    this.pending.length = 0;
    this.replaying = false;
    this.overflowed = false;
    return { events: merged, overflowed };
  }

  public clear(): void {
    this.pending.length = 0;
    this.replaying = false;
    this.overflowed = false;
  }
}

/**
 * Socket.IO real-time broadcast hub for Krikbuzz Live.
 */
export class SocketHub {
  private readonly io: SocketIOServer;
  private readonly eventBuffer = new RealtimeEventBuffer();
  private readonly replayBalls: AuthoritativeReplayFn | undefined;
  private readonly redisAdapterEnabled: boolean;
  private readonly maxRoomsPerSocket: number;
  private readonly maxReplayBuffer: number;
  private readonly socketReplayBuffers = new Map<string, SocketReplayBuffer>();
  private closePromise: Promise<void> | null = null;

  constructor(
    httpServer: http.Server,
    allowedOrigins: string[],
    pathOrOptions: string | SocketHubOptions = '/socket.io'
  ) {
    const options: SocketHubOptions =
      typeof pathOrOptions === 'string' ? { path: pathOrOptions } : pathOrOptions;

    this.replayBalls = options.replayBalls;
    this.maxRoomsPerSocket = options.maxRoomsPerSocket ?? MAX_ROOMS_PER_SOCKET;
    this.maxReplayBuffer = options.maxReplayBuffer ?? MAX_REPLAY_LIVE_BUFFER;

    this.io = new SocketIOServer(httpServer, {
      path: options.path ?? '/socket.io',
      maxHttpBufferSize: MAX_HTTP_BUFFER_SIZE,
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
      const subscribedMatches = new Set<string>();
      const replayBuffer = new SocketReplayBuffer(this.maxReplayBuffer);
      this.socketReplayBuffers.set(socket.id, replayBuffer);

      const rawEmit = socket.emit.bind(socket);
      const emitOnce = (event: SequencedRealtimeEvent): void => {
        const key = `${event.matchId ?? '*'}:${event.type}:${event.seq}`;
        if (sentKeys.has(key)) return;
        sentKeys.add(key);
        if (sentKeys.size > 2000) {
          const oldest = sentKeys.values().next().value;
          if (oldest) sentKeys.delete(oldest);
        }
        rawEmit(event.type, event);
      };

      const joinMatchSafely = (rawMatchId: unknown): string | null => {
        if (!isValidMatchId(rawMatchId)) {
          rawEmit('error:subscription', { message: 'Invalid match ID' });
          return null;
        }
        const matchId = rawMatchId.trim();
        if (!subscribedMatches.has(matchId) && subscribedMatches.size >= this.maxRoomsPerSocket) {
          rawEmit('error:subscription', {
            message: `Room subscription limit exceeded (max ${this.maxRoomsPerSocket})`,
          });
          return null;
        }
        subscribedMatches.add(matchId);
        void socket.join(`match:${matchId}`);
        return matchId;
      };

      // Auto-subscribe and auto-replay when client connects with ?matchId=<id>&since=<seq>
      const queryMatchId = socket.handshake.query.matchId;
      const querySince = socket.handshake.query.since;
      if (queryMatchId !== undefined) {
        const roomMatchId = joinMatchSafely(queryMatchId);
        if (roomMatchId && querySince !== undefined) {
          const parsedSince = Number(querySince);
          const safeSince =
            Number.isFinite(parsedSince) && parsedSince >= 0 ? Math.floor(parsedSince) : 0;
          void this.performReplay(socket, roomMatchId, safeSince, replayBuffer, emitOnce, rawEmit);
        }
      }

      socket.on('match:subscribe', (matchId: unknown) => {
        joinMatchSafely(matchId);
      });

      socket.on('match:unsubscribe', (matchId: unknown) => {
        if (!isValidMatchId(matchId)) return;
        const clean = matchId.trim();
        subscribedMatches.delete(clean);
        void socket.leave(`match:${clean}`);
      });

      socket.on('events:replay', (data: unknown) => {
        const lastSeq =
          typeof data === 'object' &&
          data !== null &&
          'lastSeq' in data &&
          typeof (data as { lastSeq?: unknown }).lastSeq === 'number'
            ? (data as { lastSeq: number }).lastSeq
            : 0;
        const rawMatchId =
          typeof data === 'object' &&
          data !== null &&
          'matchId' in data
            ? (data as { matchId?: unknown }).matchId
            : undefined;
        const matchId = rawMatchId !== undefined && isValidMatchId(rawMatchId)
          ? rawMatchId.trim()
          : undefined;

        void this.performReplay(socket, matchId, lastSeq, replayBuffer, emitOnce, rawEmit);
      });

      socket.on('disconnect', () => {
        replayBuffer.clear();
        this.socketReplayBuffers.delete(socket.id);
        subscribedMatches.clear();
        sentKeys.clear();
      });
    });
  }

  private async performReplay(
    socket: Socket,
    matchId: string | undefined,
    since: number,
    replayBuffer: SocketReplayBuffer,
    emitOnce: (event: SequencedRealtimeEvent) => void,
    rawEmit: (event: string, ...args: unknown[]) => boolean
  ): Promise<void> {
    const safeSince = Number.isFinite(since) && since >= 0 ? Math.floor(since) : 0;
    replayBuffer.begin();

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

    if (!socket.connected) {
      replayBuffer.clear();
      return;
    }

    const { events, overflowed } = replayBuffer.finish(authoritativeMissed, localMissed, safeSince);
    for (const event of events) {
      emitOnce(event);
    }
    if (overflowed) {
      rawEmit('replay:overflow', {
        matchId,
        message: 'Replay buffer overflowed; client should re-sync via GET /api/matches/:id/balls',
      });
    }
  }

  private routeEventToRoom(matchId: string, event: SequencedRealtimeEvent): void {
    const roomName = `match:${matchId}`;
    const room = this.io.sockets.adapter.rooms.get(roomName);
    if (room) {
      for (const socketId of room) {
        const buffer = this.socketReplayBuffers.get(socketId);
        if (buffer && buffer.isReplaying) {
          buffer.push(event);
        }
      }
    }
    // Emit immediately to sockets NOT currently replaying (and propagate via Redis adapter).
    const replayingIds = [...this.socketReplayBuffers.entries()]
      .filter(([, buf]) => buf.isReplaying)
      .map(([id]) => id);

    let target = this.io.to(roomName);
    for (const id of replayingIds) {
      target = target.except(id);
    }
    target.emit(event.type, event);
    if (event.type === 'ball') {
      target.emit('match:ball', event);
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
    this.routeEventToRoom(matchId, event);
    return event;
  }

  public broadcastChatMessage(matchId: string, payload: unknown): SequencedRealtimeEvent {
    const event = this.eventBuffer.append('chat:message', 'LIVE_PROVIDER', payload, matchId);
    this.routeEventToRoom(matchId, event);
    return event;
  }

  public async close(): Promise<void> {
    if (!this.closePromise) {
      this.socketReplayBuffers.forEach((b) => b.clear());
      this.socketReplayBuffers.clear();
      this.closePromise = this.io.close();
    }
    await this.closePromise;
  }
}
