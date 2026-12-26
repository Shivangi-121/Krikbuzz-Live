import type { ManagedRedisClient } from '../../config/redis';
import {
  InMemorySlidingWindowRateLimiter,
  RedisSlidingWindowRateLimiter,
  type DistributedRateLimiter,
  type RateLimitResult,
} from '../../utils/rateLimiter';

export const CHAT_RATE_WINDOW_MS = 10_000;
export const CHAT_RATE_MAX_MESSAGES = 5;
export const CHAT_PREMOD_RATE_WINDOW_MS = 10_000;
export const CHAT_PREMOD_RATE_MAX_REQUESTS = 15;

export type { RateLimitResult };
export type ChatRateLimiter = DistributedRateLimiter;

export class InMemoryChatRateLimiter extends InMemorySlidingWindowRateLimiter {
  constructor(maxMessages = CHAT_RATE_MAX_MESSAGES, windowMs = CHAT_RATE_WINDOW_MS) {
    super(maxMessages, windowMs);
  }
}

export class RedisChatRateLimiter extends RedisSlidingWindowRateLimiter {
  constructor(
    redis: ManagedRedisClient,
    options: {
      maxMessages?: number;
      windowMs?: number;
      keyPrefix?: string;
      failClosed?: boolean;
    } = {}
  ) {
    super(redis, {
      keyPrefix: options.keyPrefix ?? 'krikbuzz:ratelimit:chat',
      maxRequests: options.maxMessages ?? CHAT_RATE_MAX_MESSAGES,
      windowMs: options.windowMs ?? CHAT_RATE_WINDOW_MS,
      failClosed: options.failClosed ?? true,
    });
  }
}
