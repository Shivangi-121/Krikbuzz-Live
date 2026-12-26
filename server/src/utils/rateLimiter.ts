import { randomUUID } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { sanitizeRedisError, type ManagedRedisClient } from '../config/redis';
import { AppError } from '../middleware/errorHandler';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

export interface DistributedRateLimiter {
  consume(subject: string): Promise<RateLimitResult>;
}

/**
 * Atomic sliding-window rate limiter executed as a single Redis Lua script.
 * Guarantees exact limits across ALL backend instances under concurrent bursts.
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

export interface RedisRateLimiterOptions {
  keyPrefix: string;
  maxRequests: number;
  windowMs: number;
  /** When true (default in production), throws HTTP 503 if Redis fails instead of bypassing limits. */
  failClosed?: boolean;
}

export class RedisSlidingWindowRateLimiter implements DistributedRateLimiter {
  private readonly redis: ManagedRedisClient;
  private readonly keyPrefix: string;
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly failClosed: boolean;

  constructor(redis: ManagedRedisClient, options: RedisRateLimiterOptions) {
    this.redis = redis;
    this.keyPrefix = options.keyPrefix;
    this.maxRequests = options.maxRequests;
    this.windowMs = options.windowMs;
    this.failClosed = options.failClosed ?? true;
  }

  public async consume(subject: string): Promise<RateLimitResult> {
    const safeSubject = subject.trim() || 'anonymous';
    const key = `${this.keyPrefix}:${safeSubject}`;
    const now = Date.now();
    const member = `${now}:${randomUUID()}`;

    try {
      const raw = (await this.redis.eval(SLIDING_WINDOW_LUA, {
        keys: [key],
        arguments: [String(now), String(this.windowMs), String(this.maxRequests), member],
      })) as [number, number, number];

      return {
        allowed: Number(raw[0]) === 1,
        remaining: Number(raw[1]),
        retryAfterMs: Number(raw[2]),
      };
    } catch (error) {
      console.error(
        `[RateLimiter:${this.keyPrefix}] Redis error: ${sanitizeRedisError(error)}`
      );
      if (this.failClosed) {
        throw new AppError('Rate limit service temporarily unavailable', 503);
      }
      return {
        allowed: true,
        remaining: 1,
        retryAfterMs: 0,
      };
    }
  }
}

/**
 * Process-local sliding-window rate limiter strictly for unit tests
 * and explicit single-instance local development.
 */
export class InMemorySlidingWindowRateLimiter implements DistributedRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  public async consume(subject: string): Promise<RateLimitResult> {
    const key = subject.trim() || 'anonymous';
    const now = Date.now();
    const recent = (this.buckets.get(key) ?? []).filter((ts) => now - ts < this.windowMs);

    if (recent.length >= this.maxRequests) {
      const oldest = recent[0] ?? now;
      const retryAfterMs = Math.max(0, this.windowMs - (now - oldest));
      this.buckets.set(key, recent);
      return { allowed: false, remaining: 0, retryAfterMs };
    }

    recent.push(now);
    this.buckets.set(key, recent);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - recent.length),
      retryAfterMs: 0,
    };
  }
}

/**
 * Resolves a rate-limit identity safely without trusting spoofable X-Forwarded-For
 * headers directly. Express `req.ip` only honors forwarded headers when `trust proxy`
 * is explicitly configured on the app.
 */
export function resolveRateLimitIdentity(req: Request): string {
  if (req.user?.sub) {
    return `user:${req.user.sub}`;
  }
  return `ip:${req.ip || req.socket.remoteAddress || 'unknown'}`;
}

/**
 * Creates an Express middleware enforcing a DistributedRateLimiter.
 */
export function createRateLimitMiddleware(
  limiter: DistributedRateLimiter,
  options: {
    errorMessage: string;
    keyExtractor?: (req: Request) => string;
  }
) {
  const keyExtractor = options.keyExtractor ?? resolveRateLimitIdentity;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const subject = keyExtractor(req);
      const result = await limiter.consume(subject);
      if (!result.allowed) {
        next(new AppError(options.errorMessage, 429));
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}
