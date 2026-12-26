import { randomUUID } from 'crypto';
import type { ManagedRedisClient } from '../config/redis';
import { sanitizeRedisError } from '../config/redis';

export interface LeaderLeaseStore {
  tryAcquire(key: string, ownerId: string, ttlMs: number): Promise<boolean>;
  renew(key: string, ownerId: string, ttlMs: number): Promise<boolean>;
  release(key: string, ownerId: string): Promise<boolean>;
}

const RENEW_LEASE_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[2]))
else
  return 0
end
`;

const RELEASE_LEASE_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
else
  return 0
end
`;

/**
 * Production Redis-backed lease store reusing the existing node-redis client.
 *
 * - Acquire: `SET key ownerId NX PX ttlMs`
 * - Renew: atomic Lua script checking owner ID before `PEXPIRE`
 * - Release: atomic Lua script checking owner ID before `DEL`
 */
export class RedisLeaderLeaseStore implements LeaderLeaseStore {
  private readonly redis: ManagedRedisClient;

  constructor(redis: ManagedRedisClient) {
    this.redis = redis;
  }

  public async tryAcquire(key: string, ownerId: string, ttlMs: number): Promise<boolean> {
    const result = await this.redis.set(key, ownerId, {
      NX: true,
      PX: ttlMs,
    });
    return result === 'OK';
  }

  public async renew(key: string, ownerId: string, ttlMs: number): Promise<boolean> {
    const result = await this.redis.eval(RENEW_LEASE_LUA, {
      keys: [key],
      arguments: [ownerId, String(ttlMs)],
    });
    return Number(result) === 1;
  }

  public async release(key: string, ownerId: string): Promise<boolean> {
    const result = await this.redis.eval(RELEASE_LEASE_LUA, {
      keys: [key],
      arguments: [ownerId],
    });
    return Number(result) === 1;
  }
}

/**
 * Deterministic in-memory lease store for unit tests.
 */
export class InMemoryLeaderLeaseStore implements LeaderLeaseStore {
  private readonly leases = new Map<string, { ownerId: string; expiresAt: number }>();

  public async tryAcquire(key: string, ownerId: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    const existing = this.leases.get(key);
    if (existing && existing.expiresAt > now) {
      return false;
    }
    this.leases.set(key, { ownerId, expiresAt: now + ttlMs });
    return true;
  }

  public async renew(key: string, ownerId: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    const existing = this.leases.get(key);
    if (!existing || existing.expiresAt <= now || existing.ownerId !== ownerId) {
      return false;
    }
    existing.expiresAt = now + ttlMs;
    return true;
  }

  public async release(key: string, ownerId: string): Promise<boolean> {
    const now = Date.now();
    const existing = this.leases.get(key);
    if (!existing || existing.expiresAt <= now || existing.ownerId !== ownerId) {
      return false;
    }
    this.leases.delete(key);
    return true;
  }
}

export interface LeaderElectorConfig {
  store: LeaderLeaseStore;
  leaseKey: string;
  ttlMs: number;
  ownerId?: string;
  renewIntervalMs?: number;
  retryIntervalMs?: number;
  onAcquire: () => Promise<void> | void;
  onLose: (reason: string) => Promise<void> | void;
}

/**
 * Coordinates single-leader execution across horizontally scaled backend instances.
 *
 * Guarantees:
 * - Fail-closed: if renewal fails or throws (e.g. Redis outage), leadership is revoked
 *   immediately and `onLose` is invoked before any further tick executes.
 * - Uses recursive `setTimeout` so slow Redis round-trips never cause overlapping renewals.
 * - Graceful `stop()` releases the lease atomically only if owned by this instance.
 */
export class LeaderElector {
  private readonly store: LeaderLeaseStore;
  private readonly leaseKey: string;
  private readonly ttlMs: number;
  private readonly ownerId: string;
  private readonly renewIntervalMs: number;
  private readonly retryIntervalMs: number;
  private readonly onAcquire: () => Promise<void> | void;
  private readonly onLose: (reason: string) => Promise<void> | void;

  private active = false;
  private stopRequested = false;
  private isLeader = false;
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<void> | null = null;

  constructor(config: LeaderElectorConfig) {
    this.store = config.store;
    this.leaseKey = config.leaseKey;
    this.ttlMs = config.ttlMs;
    this.ownerId = config.ownerId ?? `inst-${randomUUID()}`;
    this.renewIntervalMs = config.renewIntervalMs ?? Math.max(50, Math.floor(config.ttlMs / 3));
    this.retryIntervalMs = config.retryIntervalMs ?? Math.max(50, Math.floor(config.ttlMs / 3));
    this.onAcquire = config.onAcquire;
    this.onLose = config.onLose;
  }

  public get id(): string {
    return this.ownerId;
  }

  public get leader(): boolean {
    return this.isLeader;
  }

  public get running(): boolean {
    return this.active;
  }

  public async start(): Promise<void> {
    if (this.active) {
      return;
    }
    this.stopRequested = false;
    this.active = true;
    await this.step();
    if (this.active) {
      this.scheduleNext();
    }
  }

  public async stop(): Promise<void> {
    if (!this.active && this.timer === null && this.inFlight === null && !this.isLeader) {
      return;
    }

    this.stopRequested = true;
    this.active = false;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    if (this.inFlight !== null) {
      await this.inFlight;
    }

    if (this.isLeader) {
      this.isLeader = false;
      await this.onLose('shutdown');
      try {
        await this.store.release(this.leaseKey, this.ownerId);
      } catch (error) {
        console.warn(
          `[LeaderElection] Could not release lease "${this.leaseKey}" on shutdown: ${sanitizeRedisError(error)}`
        );
      }
    }
  }

  /**
   * Forces a single acquire/renew cycle immediately (useful in tests and health hooks).
   */
  public async tickOnce(): Promise<boolean> {
    await this.step();
    return this.isLeader;
  }

  private scheduleNext(): void {
    if (!this.active) return;
    const delay = this.isLeader ? this.renewIntervalMs : this.retryIntervalMs;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.inFlight = this.step().finally(() => {
        this.inFlight = null;
        if (this.active) {
          this.scheduleNext();
        }
      });
    }, delay);
  }

  private async step(): Promise<void> {
    if (this.isLeader) {
      try {
        const renewed = await this.store.renew(this.leaseKey, this.ownerId, this.ttlMs);
        if (!renewed) {
          console.warn(
            `[LeaderElection] Lost lease "${this.leaseKey}" (owner=${this.ownerId}). Stopping simulator.`
          );
          this.isLeader = false;
          await this.onLose('lease_lost');
        }
      } catch (error) {
        // Fail closed on Redis unavailability.
        console.error(
          `[LeaderElection] Lease renewal error for "${this.leaseKey}": ${sanitizeRedisError(error)}. Failing closed.`
        );
        this.isLeader = false;
        await this.onLose('redis_error');
      }
      return;
    }

    try {
      const acquired = await this.store.tryAcquire(this.leaseKey, this.ownerId, this.ttlMs);
      if (acquired && !this.stopRequested) {
        this.isLeader = true;
        console.log(
          `[LeaderElection] Acquired lease "${this.leaseKey}" (owner=${this.ownerId}, ttl=${this.ttlMs}ms).`
        );
        await this.onAcquire();
      } else if (acquired && this.stopRequested) {
        // Stopped while acquiring: release immediately.
        await this.store.release(this.leaseKey, this.ownerId).catch(() => undefined);
      }
    } catch (error) {
      // Fail closed: remain non-leader when Redis cannot be reached.
      console.error(
        `[LeaderElection] Lease acquire error for "${this.leaseKey}": ${sanitizeRedisError(error)}.`
      );
    }
  }
}
