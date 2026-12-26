/**
 * Real Upstash TLS Redis Integration Tests for Phase 3A:
 * Shared pre-moderation, AI Ask, and player-enrichment refresh rate limiters.
 *
 * Run with: npm run test:ratelimits
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import {
  connectRedisBundle,
  sanitizeRedisError,
  type RedisConnectionBundle,
} from '../config/redis';
import { RedisSlidingWindowRateLimiter } from '../utils/rateLimiter';

dotenv.config();

const REDIS_URL = process.env.REDIS_URL?.trim();

describe('Phase 3A — Real Redis Distributed Rate-Limit Integration Tests', () => {
  let bundleA: RedisConnectionBundle | null = null;
  let bundleB: RedisConnectionBundle | null = null;
  const ts = Date.now();
  const preModPrefix = `krikbuzz:test:p3a:premod:${ts}`;
  const askPrefix = `krikbuzz:test:p3a:ask:${ts}`;
  const refreshPrefix = `krikbuzz:test:p3a:refresh:${ts}`;

  before(async () => {
    if (!REDIS_URL) {
      throw new Error('REDIS_URL is missing in server/.env (no localhost fallback allowed).');
    }
    try {
      bundleA = await connectRedisBundle(REDIS_URL, {
        label: 'RateLimitTestA',
        maxRetries: 2,
        connectTimeoutMs: 10_000,
      });
      const ping = await bundleA.ping();
      if (!ping.ok) throw new Error('PING failed');
      bundleB = await connectRedisBundle(REDIS_URL, {
        label: 'RateLimitTestB',
        maxRetries: 2,
        connectTimeoutMs: 10_000,
      });
    } catch (error) {
      await bundleA?.close();
      await bundleB?.close();
      bundleA = null;
      bundleB = null;
      throw new Error(`Redis connection failed: ${sanitizeRedisError(error)}`);
    }
  });

  after(async () => {
    if (bundleA) {
      await bundleA.commandClient
        .del([
          `${preModPrefix}:user:1`,
          `${askPrefix}:user:ask1`,
          `${refreshPrefix}:ip:10.0.0.1`,
        ])
        .catch(() => undefined);
    }
    await bundleA?.close();
    await bundleB?.close();
  });

  it('shares chat pre-moderation limit across two instances under concurrent burst', async () => {
    assert.ok(bundleA && bundleB);
    const limA = new RedisSlidingWindowRateLimiter(bundleA.commandClient, {
      keyPrefix: preModPrefix,
      maxRequests: 5,
      windowMs: 10_000,
    });
    const limB = new RedisSlidingWindowRateLimiter(bundleB.commandClient, {
      keyPrefix: preModPrefix,
      maxRequests: 5,
      windowMs: 10_000,
    });

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? limA : limB).consume('user:1'))
    );
    assert.equal(results.filter((r) => r.allowed).length, 5);
    assert.equal(results.filter((r) => !r.allowed).length, 5);
  });

  it('shares AI Ask 15/min quota across two instances', async () => {
    assert.ok(bundleA && bundleB);
    const limA = new RedisSlidingWindowRateLimiter(bundleA.commandClient, {
      keyPrefix: askPrefix,
      maxRequests: 15,
      windowMs: 60_000,
    });
    const limB = new RedisSlidingWindowRateLimiter(bundleB.commandClient, {
      keyPrefix: askPrefix,
      maxRequests: 15,
      windowMs: 60_000,
    });

    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? limA : limB).consume('user:ask1'))
    );
    assert.equal(results.filter((r) => r.allowed).length, 15);
    assert.equal(results.filter((r) => !r.allowed).length, 5);
  });

  it('shares player-enrichment refresh 5/min quota across two instances', async () => {
    assert.ok(bundleA && bundleB);
    const limA = new RedisSlidingWindowRateLimiter(bundleA.commandClient, {
      keyPrefix: refreshPrefix,
      maxRequests: 5,
      windowMs: 60_000,
    });
    const limB = new RedisSlidingWindowRateLimiter(bundleB.commandClient, {
      keyPrefix: refreshPrefix,
      maxRequests: 5,
      windowMs: 60_000,
    });

    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => (i % 2 === 0 ? limA : limB).consume('ip:10.0.0.1'))
    );
    assert.equal(results.filter((r) => r.allowed).length, 5);
    assert.equal(results.filter((r) => !r.allowed).length, 3);
  });
});
