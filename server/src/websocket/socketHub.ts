import type http from 'http';
import { Server as SocketIOServer } from 'socket.io';
import type { LiveMatchesApiResponse, MatchDataSource } from '../modules/cricket-data/cricketData.types';

export interface SequencedRealtimeEvent<T = unknown> {
  seq: number;
  type: 'cricket:live_matches' | 'ball' | 'match:ball' | 'chat:message';
  matchSource: MatchDataSource;
  matchId?: string;
  timestamp: string;
  payload: T;
}

const MAX_REPLAY_BUFFER = 200;

/**
 * Pure sequence & replay buffer manager (unit-testable without a network socket).
 * Guarantees strictly increasing sequence numbers and ordered replay with no duplicates.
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
    matchId?: string
  ): SequencedRealtimeEvent<T> {
    this.seq += 1;
    const event: SequencedRealtimeEvent<T> = {
      seq: this.seq,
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
    return this.buffer.filter((event) => event.seq > safeSince);
  }
}

/**
 * Socket.IO real-time broadcast hub for Krikbuzz Live.
 *
 * - Keeps real provider updates (`LIVE_PROVIDER`) and demo simulator events (`DEMO_SIMULATOR`)
 *   explicitly tagged on every emitted envelope.
 * - Supports automatic reconnect replay via `events:replay` with `{ lastSeq }`.
 */
export class SocketHub {
  private readonly io: SocketIOServer;
  private readonly eventBuffer = new RealtimeEventBuffer();

  constructor(httpServer: http.Server, allowedOrigins: string[], path = '/socket.io') {
    this.io = new SocketIOServer(httpServer, {
      path,
      cors: {
        origin: allowedOrigins,
        credentials: true,
      },
    });

    this.io.on('connection', (socket) => {
      // Auto-subscribe and auto-replay when client connects with ?matchId=<id>&since=<seq>
      const queryMatchId = socket.handshake.query.matchId;
      const querySince = socket.handshake.query.since;
      if (typeof queryMatchId === 'string' && queryMatchId.trim().length > 0) {
        const roomMatchId = queryMatchId.trim();
        void socket.join(`match:${roomMatchId}`);
        if (querySince !== undefined) {
          const parsedSince = Number(querySince);
          const missed = this.eventBuffer.replaySince(
            Number.isFinite(parsedSince) ? parsedSince : 0
          );
          for (const event of missed) {
            if (!event.matchId || event.matchId === roomMatchId) {
              socket.emit(event.type, event);
            }
          }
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

        const missed = this.eventBuffer.replaySince(lastSeq);
        for (const event of missed) {
          socket.emit(event.type, event);
        }
      });
    });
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
    const event = this.eventBuffer.append('ball', 'DEMO_SIMULATOR', payload, matchId);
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
