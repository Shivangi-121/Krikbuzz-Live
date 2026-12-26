import { randomUUID } from 'crypto';
import type { ManagedRedisClient } from '../../config/redis';

export const CHAT_RATE_WINDOW_MS = 10_000;
export const CHAT_RATE_MAX_MESSAGES = 5;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

export interface ChatRateLimiter {
  consume(userId: string): Promise<RateLimitResult>;
}

/**
 * Process-local sliding-window rate limiter used for unit tests
 * and explicit single-instance local development only.
 */
export class InMemoryChatRateLimiter implements ChatRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly maxMessages: number;
  private readonly windowMs: number;

  constructor(maxMessages = CHAT_RATE_MAX_MESSAGES, windowMs = CHAT_RATE_WINDOW_MS) {
    this.maxMessages = maxMessages;
    this.windowMs = windowMs;
  }

  public async consume(userId: string): Promise<RateLimitResult> {
    const now = Date.now();
    const recent = (this.buckets.get(userId) ?? []).filter((ts) => now - ts < this.windowMs);

    if (recent.length >= this.maxMessages) {
      const oldest = recent[0] ?? now;
      const retryAfterMs = Math.max(0, this.windowMs - (now - oldest));
      this.buckets.set(userId, recent);
      return { allowed: false, remaining: 0, retryAfterMs };
    }

    recent.push(now);
    this.buckets.set(userId, recent);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxMessages - recent.length),
      retryAfterMs: 0,
    };
  }
}

/**
 * Atomic sliding-window rate limiter executed as a single Redis Lua script.
 *
 * Guarantees that across ALL backend instances sharing the same Redis, a user
 * can never exceed `maxMessages` within `windowMs`, even under concurrent bursts.
 */
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)

if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryAfter = window
  if oldest and #oldest >= 2 then
    retryAfter = math.max(0, window - (now - tonumber(oldest[2])))
  end
  return {0, 0, retryAfter}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, limit - count - 1, 0}
`;

export class RedisChatRateLimiter implements ChatRateLimiter {
  private readonly redis: ManagedRedisClient;
  private readonly maxMessages: number;
  private readonly windowMs: number;
  private readonly keyPrefix: string;

  constructor(
    redis: ManagedRedisClient,
    options: { maxMessages?: number; windowMs?: number; keyPrefix?: string } = {}
  ) {
    this.redis = redis;
    this.maxMessages = options.maxMessages ?? CHAT_RATE_MAX_MESSAGES;
    this.windowMs = options.windowMs ?? CHAT_RATE_WINDOW_MS;
    this.keyPrefix = options.keyPrefix ?? 'krikbuzz:ratelimit:chat';
  }

  public async consume(userId: string): Promise<RateLimitResult> {
    const key = `${this.keyPrefix}:${userId}`;
    const now = Date.now();
    const member = `${now}:${randomUUID()}`;

    const raw = (await this.redis.eval(SLIDING_WINDOW_LUA, {
      keys: [key],
      arguments: [String(now), String(this.windowMs), String(this.maxMessages), member],
    })) as [number, number, number];

    return {
      allowed: Number(raw[0]) === 1,
      remaining: Number(raw[1]),
      retryAfterMs: Number(raw[2]),
    };
  }
}
