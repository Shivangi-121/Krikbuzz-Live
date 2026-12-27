import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  AICommentaryEvent,
  LiveMatchesApiResponse,
  MatchDataSource,
} from '../types/cricket';

export type SocketConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

interface SequencedLiveMatchesEvent {
  seq: number;
  type: 'cricket:live_matches';
  matchSource: MatchDataSource;
  timestamp: string;
  payload: LiveMatchesApiResponse;
}

interface SequencedAICommentaryEnvelope {
  seq: number;
  type: 'commentary:ai';
  matchSource: MatchDataSource;
  matchId?: string;
  timestamp: string;
  payload: AICommentaryEvent;
}

export interface UseLiveSocketOptions {
  onLiveMatches?: (payload: LiveMatchesApiResponse) => void;
  onAICommentary?: (event: AICommentaryEvent) => void;
  matchId?: string;
}

export interface UseLiveSocketResult {
  socketState: SocketConnectionState;
  lastSeq: number;
}

const SOCKET_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

/**
 * Connects to the backend Socket.IO hub with:
 * - Automatic reconnection
 * - Sequence-tracked deduplication (ignores duplicate or out-of-order events)
 * - Missed-event replay via `events:replay` on every reconnect
 */
export function useLiveSocket(options: UseLiveSocketOptions = {}): UseLiveSocketResult {
  const [socketState, setSocketState] = useState<SocketConnectionState>('connecting');
  const [lastSeq, setLastSeq] = useState(0);
  const lastSeqRef = useRef(0);
  const onLiveMatchesRef = useRef(options.onLiveMatches);
  const onAICommentaryRef = useRef(options.onAICommentary);

  onLiveMatchesRef.current = options.onLiveMatches;
  onAICommentaryRef.current = options.onAICommentary;

  useEffect(() => {
    const socket: Socket = io(SOCKET_URL, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    });

    const handleLiveMatches = (event: SequencedLiveMatchesEvent) => {
      if (!event || typeof event.seq !== 'number') return;
      // Ignore duplicate or out-of-order events.
      if (event.seq <= lastSeqRef.current) return;

      lastSeqRef.current = event.seq;
      setLastSeq(event.seq);
      onLiveMatchesRef.current?.(event.payload);
    };

    const handleAICommentary = (envelope: SequencedAICommentaryEnvelope) => {
      const payload = envelope?.payload;
      if (!payload || !payload.eventKey) return;
      if (options.matchId && payload.matchId !== options.matchId) return;
      onAICommentaryRef.current?.(payload);
    };

    socket.on('connect', () => {
      setSocketState('connected');
      if (options.matchId) {
        socket.emit('match:subscribe', options.matchId);
      }
      // Replay any events missed while disconnected.
      socket.emit('events:replay', { lastSeq: lastSeqRef.current });
    });

    socket.on('disconnect', () => {
      setSocketState('disconnected');
    });

    socket.io.on('reconnect_attempt', () => {
      setSocketState('reconnecting');
    });

    socket.on('cricket:live_matches', handleLiveMatches);
    socket.on('commentary:ai', handleAICommentary);

    return () => {
      if (options.matchId) {
        socket.emit('match:unsubscribe', options.matchId);
      }
      socket.off('cricket:live_matches', handleLiveMatches);
      socket.off('commentary:ai', handleAICommentary);
      socket.disconnect();
    };
  }, [options.matchId]);

  return { socketState, lastSeq };
}
