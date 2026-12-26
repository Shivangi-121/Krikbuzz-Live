import { randomUUID } from 'crypto';
import type { ManagedRedisClient } from '../config/redis';
import { sanitizeRedisError } from '../config/redis';
import { StaleLeaderError, type FencingContext } from '../utils/fencing';

export interface LeaderLeaseStore {
  tryAcquire(key: string, ownerId: string, ttlMs: number): Promise<boolean>;
  /**
   * Atomically acquires the lease AND allocates a strictly increasing fencing epoch.
   * Returns the positive integer epoch on success, or null if held by another owner.
   */
  tryAcquireWithEpoch(key: string, ownerId: string, ttlMs: number): Promise<number | null>;
  /**
   * Atomically bumps the Redis epoch counter to at least `minEpoch` (never lowers it).
   * Used for safe recovery if Redis lost its epoch counter while PostgreSQL has a higher epoch.
   */
  fastForwardEpoch(key: string, minEpoch: number): Promise<number>;
  renew(key: string, ownerId: string, ttlMs: number): Promise<boolean>;
  release(key: string, ownerId: string): Promise<boolean>;
}

/**
 * Atomic acquire + monotonic epoch allocation.
 * Uses a persistent `${key}:epoch` counter so epochs never regress after TTL expiry or release.
 */
const ACQUIRE_WITH_EPOCH_LUA = `
local leaseKey = KEYS[1]
local epochKey = KEYS[2]
local ownerId = ARGV[1]
local ttlMs = tonumber(ARGV[2])

if redis.call('SET', leaseKey, ownerId, 'NX', 'PX', ttlMs) then
  return redis.call('INCR', epochKey)
end
return 0
`;

const FAST_FORWARD_EPOCH_LUA = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
local target = tonumber(ARGV[1])
if current < target then
  redis.call('SET', KEYS[1], tostring(target))
  return target
end
return current
`;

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
 * - Acquire + epoch: single atomic Lua script (`SET NX PX` + `INCR`)
 * - Renew: atomic Lua script checking owner ID before `PEXPIRE`
 * - Release: atomic Lua script checking owner ID before `DEL`
 */
export class RedisLeaderLeaseStore implements LeaderLeaseStore {
  private readonly redis: ManagedRedisClient;

  constructor(redis: ManagedRedisClient) {
    this.redis = redis;
  }

  public async tryAcquire(key: string, ownerId: string, ttlMs: number): Promise<boolean> {
    return (await this.tryAcquireWithEpoch(key, ownerId, ttlMs)) !== null;
  }

  public async tryAcquireWithEpoch(
    key: string,
    ownerId: string,
    ttlMs: number
  ): Promise<number | null> {
    const epochKey = `${key}:epoch`;
    const result = await this.redis.eval(ACQUIRE_WITH_EPOCH_LUA, {
      keys: [key, epochKey],
      arguments: [ownerId, String(ttlMs)],
    });
    const epoch = Number(result);
    return Number.isInteger(epoch) && epoch > 0 ? epoch : null;
  }

  public async fastForwardEpoch(key: string, minEpoch: number): Promise<number> {
    const epochKey = `${key}:epoch`;
    const result = await this.redis.eval(FAST_FORWARD_EPOCH_LUA, {
      keys: [epochKey],
      arguments: [String(Math.max(0, Math.floor(minEpoch)))],
    });
    return Number(result);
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
 * Deterministic in-memory lease store with monotonic epoch counter for unit tests.
 */
export class InMemoryLeaderLeaseStore implements LeaderLeaseStore {
  private readonly leases = new Map<string, { ownerId: string; expiresAt: number }>();
  private readonly epochs = new Map<string, number>();

  public async tryAcquire(key: string, ownerId: string, ttlMs: number): Promise<boolean> {
    return (await this.tryAcquireWithEpoch(key, ownerId, ttlMs)) !== null;
  }

  public async tryAcquireWithEpoch(
    key: string,
    ownerId: string,
    ttlMs: number
  ): Promise<number | null> {
    const now = Date.now();
    const existing = this.leases.get(key);
    if (existing && existing.expiresAt > now) {
      return null;
    }
    const nextEpoch = (this.epochs.get(key) ?? 0) + 1;
    this.epochs.set(key, nextEpoch);
    this.leases.set(key, { ownerId, expiresAt: now + ttlMs });
    return nextEpoch;
  }

  public async fastForwardEpoch(key: string, minEpoch: number): Promise<number> {
    const current = this.epochs.get(key) ?? 0;
    const target = Math.max(current, Math.floor(minEpoch));
    this.epochs.set(key, target);
    return target;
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
  /**
   * Optional transactional fence activator executed immediately after Redis lease
   * acquisition and BEFORE marking this instance as leader or starting work.
   * Ensures stale former leaders are rejected in PostgreSQL before any new tick runs.
   */
  activateFence?: (fencing: FencingContext) => Promise<void>;
  onAcquire: (fencing: FencingContext) => Promise<void> | void;
  onLose: (reason: string) => Promise<void> | void;
}

/**
 * Coordinates single-leader execution across horizontally scaled backend instances.
 *
 * Guarantees:
 * - Every successful lease acquisition allocates a strictly increasing fencing epoch.
 * - Fail-closed: `revokeImmediately()` or any renewal error immediately clears
 *   leadership and epoch, calling `onLose` before any further tick executes.
 * - Reconnection never restores leadership automatically; a fresh acquisition is required.
 * - Graceful `stop()` releases the lease atomically only if owned by this instance.
 */
export class LeaderElector {
  private readonly store: LeaderLeaseStore;
  private readonly leaseKey: string;
  private readonly ttlMs: number;
  private readonly ownerId: string;
  private readonly renewIntervalMs: number;
  private readonly retryIntervalMs: number;
  private readonly activateFence: ((fencing: FencingContext) => Promise<void>) | undefined;
  private readonly onAcquire: (fencing: FencingContext) => Promise<void> | void;
  private readonly onLose: (reason: string) => Promise<void> | void;

  private active = false;
  private stopRequested = false;
  private isLeader = false;
  private currentEpoch: number | null = null;
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<void> | null = null;

  constructor(config: LeaderElectorConfig) {
    this.store = config.store;
    this.leaseKey = config.leaseKey;
    this.ttlMs = config.ttlMs;
    this.ownerId = config.ownerId ?? `inst-${randomUUID()}`;
    this.renewIntervalMs = config.renewIntervalMs ?? Math.max(50, Math.floor(config.ttlMs / 3));
    this.retryIntervalMs = config.retryIntervalMs ?? Math.max(50, Math.floor(config.ttlMs / 3));
    this.activateFence = config.activateFence;
    this.onAcquire = config.onAcquire;
    this.onLose = config.onLose;
  }

  public get id(): string {
    return this.ownerId;
  }

  public get leader(): boolean {
    return this.isLeader;
  }

  public get epoch(): number | null {
    return this.currentEpoch;
  }

  public get running(): boolean {
    return this.active;
  }

  public getFencingContext(): FencingContext | null {
    if (!this.isLeader || this.currentEpoch === null) {
      return null;
    }
    return {
      fenceKey: this.leaseKey,
      epoch: this.currentEpoch,
      ownerId: this.ownerId,
    };
  }

  /**
   * Immediately revokes leadership without waiting for the next renewal timer.
   * Used when Redis emits `error` or `reconnecting` events.
   * Never restores leadership automatically on reconnect.
   */
  public async revokeImmediately(reason: string): Promise<void> {
    if (!this.isLeader && this.currentEpoch === null) {
      return;
    }
    this.isLeader = false;
    this.currentEpoch = null;
    console.warn(
      `[LeaderElection] Immediately revoked lease "${this.leaseKey}" (owner=${this.ownerId}, reason=${reason}).`
    );
    await this.onLose(reason);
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
      this.currentEpoch = null;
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
   * Forces a single acquire/renew cycle immediately.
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
            `[LeaderElection] Lost lease "${this.leaseKey}" (owner=${this.ownerId}). Stopping leader work.`
          );
          this.isLeader = false;
          this.currentEpoch = null;
          await this.onLose('lease_lost');
        }
      } catch (error) {
        // Fail closed on Redis unavailability.
        console.error(
          `[LeaderElection] Lease renewal error for "${this.leaseKey}": ${sanitizeRedisError(error)}. Failing closed.`
        );
        this.isLeader = false;
        this.currentEpoch = null;
        await this.onLose('redis_error');
      }
      return;
    }

    try {
      const epoch = await this.store.tryAcquireWithEpoch(
        this.leaseKey,
        this.ownerId,
        this.ttlMs
      );
      if (epoch !== null && !this.stopRequested) {
        const fencing: FencingContext = {
          fenceKey: this.leaseKey,
          epoch,
          ownerId: this.ownerId,
        };

        // Immediately activate the fence transactionally in PostgreSQL BEFORE enabling leader work.
        if (this.activateFence) {
          try {
            await this.activateFence(fencing);
          } catch (error) {
            if (error instanceof StaleLeaderError) {
              const persistedEpoch = Number(error.currentEpoch);
              if (Number.isSafeInteger(persistedEpoch) && persistedEpoch > 0) {
                console.warn(
                  `[LeaderElection] Redis epoch ${epoch} behind PostgreSQL epoch ${persistedEpoch} for "${this.leaseKey}". Fast-forwarding Redis counter and releasing lease.`
                );
                await this.store
                  .fastForwardEpoch(this.leaseKey, persistedEpoch)
                  .catch(() => undefined);
              }
            } else {
              console.error(
                `[LeaderElection] Fence activation failed for "${this.leaseKey}": ${sanitizeRedisError(error)}. Failing closed.`
              );
            }
            await this.store.release(this.leaseKey, this.ownerId).catch(() => undefined);
            return;
          }
        }

        if (this.stopRequested) {
          await this.store.release(this.leaseKey, this.ownerId).catch(() => undefined);
          return;
        }

        this.isLeader = true;
        this.currentEpoch = epoch;
        console.log(
          `[LeaderElection] Acquired lease "${this.leaseKey}" (owner=${this.ownerId}, epoch=${epoch}, ttl=${this.ttlMs}ms).`
        );
        await this.onAcquire(fencing);
      } else if (epoch !== null && this.stopRequested) {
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
