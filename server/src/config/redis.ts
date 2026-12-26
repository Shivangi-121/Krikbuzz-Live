import { createClient, type RedisClientType } from 'redis';

export type ManagedRedisClient = RedisClientType;
export type RedisStatus = 'ready' | 'reconnecting' | 'error';
export type RedisStatusListener = (status: RedisStatus) => void;

export interface RedisConnectionBundle {
  commandClient: ManagedRedisClient;
  pubClient: ManagedRedisClient;
  subClient: ManagedRedisClient;
  ping: () => Promise<{ ok: boolean; latencyMs: number }>;
  /** Subscribe to Redis connection lifecycle changes; returns an unsubscribe function. */
  onStatusChange: (listener: RedisStatusListener) => () => void;
  close: () => Promise<void>;
}

/**
 * Strips credentials from Redis URLs inside error messages so secrets never appear in logs.
 */
export function sanitizeRedisError(error: unknown): string {
  const err = error as { message?: string; code?: string; errors?: unknown[] };
  let raw = '';
  if (error instanceof Error && error.message) {
    raw = error.message;
  } else if (Array.isArray(err?.errors) && err.errors.length > 0) {
    raw = err.errors
      .map((inner) => (inner instanceof Error ? inner.message : String(inner)))
      .filter(Boolean)
      .join('; ');
  } else if (err?.code) {
    raw = err.code;
  } else {
    raw = String(error);
  }
  return raw.replace(/rediss?:\/\/[^@\s]+@/gi, 'redis://[redacted]@') || 'Connection error';
}

function makeReconnectStrategy(maxRetries?: number) {
  return (retries: number): number | Error => {
    if (typeof maxRetries === 'number' && retries >= maxRetries) {
      return new Error(`Redis reconnect limit reached (${maxRetries} attempts)`);
    }
    // Exponential backoff capped at 5 seconds.
    return Math.min((retries + 1) * 200, 5000);
  };
}

/**
 * Opens the Redis command, pub, and sub clients needed for:
 * - Distributed Socket.IO adapter (`@socket.io/redis-adapter`)
 * - Atomic Lua-based chat rate limiting
 * - Atomic Lua-based leader election with monotonic fencing epochs
 *
 * Callers decide whether failure is fatal (production / REDIS_REQUIRED=true).
 */
export async function connectRedisBundle(
  redisUrl: string,
  options: {
    label?: string;
    maxRetries?: number;
    connectTimeoutMs?: number;
    onStatusChange?: RedisStatusListener;
  } = {}
): Promise<RedisConnectionBundle> {
  const label = options.label ?? 'Redis';
  const listeners = new Set<RedisStatusListener>();
  if (options.onStatusChange) {
    listeners.add(options.onStatusChange);
  }

  const emitStatus = (status: RedisStatus): void => {
    for (const listener of listeners) {
      try {
        listener(status);
      } catch {
        // Never allow a listener error to break Redis event handling.
      }
    }
  };

  const commandClient = createClient({
    url: redisUrl,
    socket: {
      connectTimeout: options.connectTimeoutMs ?? 5000,
      reconnectStrategy: makeReconnectStrategy(options.maxRetries),
    },
  }) as ManagedRedisClient;

  const pubClient = commandClient.duplicate() as ManagedRedisClient;
  const subClient = commandClient.duplicate() as ManagedRedisClient;

  const attachListeners = (client: ManagedRedisClient, role: string): void => {
    client.on('error', (err: unknown) => {
      console.error(`[${label}:${role}] Error: ${sanitizeRedisError(err)}`);
      emitStatus('error');
    });
    client.on('reconnecting', () => {
      console.warn(`[${label}:${role}] Reconnecting...`);
      emitStatus('reconnecting');
    });
    client.on('ready', () => {
      emitStatus('ready');
    });
  };

  attachListeners(commandClient, 'cmd');
  attachListeners(pubClient, 'pub');
  attachListeners(subClient, 'sub');

  await Promise.all([commandClient.connect(), pubClient.connect(), subClient.connect()]);

  const onStatusChange = (listener: RedisStatusListener): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const ping = async (): Promise<{ ok: boolean; latencyMs: number }> => {
    const started = Date.now();
    try {
      const reply = await commandClient.ping();
      return { ok: reply === 'PONG', latencyMs: Date.now() - started };
    } catch {
      return { ok: false, latencyMs: Date.now() - started };
    }
  };

  const close = async (): Promise<void> => {
    listeners.clear();
    const closeOne = async (client: ManagedRedisClient): Promise<void> => {
      if (!client.isOpen) return;
      try {
        await client.quit();
      } catch {
        client.disconnect();
      }
    };
    await Promise.allSettled([
      closeOne(subClient),
      closeOne(pubClient),
      closeOne(commandClient),
    ]);
  };

  return { commandClient, pubClient, subClient, ping, onStatusChange, close };
}
