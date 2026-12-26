import type { ManagedRedisClient } from '../../config/redis';
import { sanitizeRedisError } from '../../config/redis';
import type { LiveMatchesApiResponse } from './cricketData.types';

export type CricketResourceType = 'live-matches' | 'detail' | 'scorecard' | 'commentary';

export interface VersionedCacheEnvelope<T> {
  version: number;
  provider: string;
  resourceType: CricketResourceType;
  cachedAt: string;
  freshUntil: string;
  data: T;
}

export interface CacheReadResult<T> {
  envelope: VersionedCacheEnvelope<T>;
  isFresh: boolean;
}

/**
 * Key naming convention (documented):
 * - Live snapshot: `krikbuzz:snapshot:live-matches:<provider>`
 * - Detail cache:  `krikbuzz:cache:<provider>:<resourceType>:<matchId>`
 * - Fetch lock:    `krikbuzz:lock:cache:<provider>:<resourceType>:<matchId>`
 */
export function buildSnapshotKey(provider: string): string {
  return `krikbuzz:snapshot:live-matches:${encodeURIComponent(provider)}`;
}

export function buildResourceCacheKey(
  provider: string,
  resourceType: Exclude<CricketResourceType, 'live-matches'>,
  matchId: string
): string {
  return `krikbuzz:cache:${encodeURIComponent(provider)}:${resourceType}:${encodeURIComponent(matchId)}`;
}

export function buildResourceLockKey(
  provider: string,
  resourceType: Exclude<CricketResourceType, 'live-matches'>,
  matchId: string
): string {
  return `krikbuzz:lock:cache:${encodeURIComponent(provider)}:${resourceType}:${encodeURIComponent(matchId)}`;
}

/**
 * Atomic compare-and-set write: never lets an older version overwrite a newer one.
 */
const SET_IF_NEWER_LUA = `
local key = KEYS[1]
local payload = ARGV[1]
local incomingVersion = tonumber(ARGV[2])
local ttlMs = tonumber(ARGV[3])

local existing = redis.call('GET', key)
if existing then
  local ok, decoded = pcall(cjson.decode, existing)
  if ok and decoded and decoded.version and tonumber(decoded.version) > incomingVersion then
    return 0
  end
end

redis.call('SET', key, payload, 'PX', ttlMs)
return 1
`;

export function validateEnvelope<T>(
  raw: string | null,
  expectedProvider: string,
  expectedResourceType: CricketResourceType
): CacheReadResult<T> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<VersionedCacheEnvelope<T>>;
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof parsed.version !== 'number' ||
      !Number.isFinite(parsed.version) ||
      parsed.provider !== expectedProvider ||
      parsed.resourceType !== expectedResourceType ||
      typeof parsed.cachedAt !== 'string' ||
      typeof parsed.freshUntil !== 'string' ||
      parsed.data === undefined
    ) {
      return null;
    }

    const freshUntilMs = Date.parse(parsed.freshUntil);
    const isFresh = Number.isFinite(freshUntilMs) && Date.now() <= freshUntilMs;

    return {
      envelope: parsed as VersionedCacheEnvelope<T>,
      isFresh,
    };
  } catch {
    return null;
  }
}

export interface CricketDataCacheStore {
  getSnapshot(provider: string): Promise<CacheReadResult<LiveMatchesApiResponse> | null>;
  setSnapshot(
    provider: string,
    data: LiveMatchesApiResponse,
    version: number,
    ttlMs: number
  ): Promise<boolean>;
  getResource<T>(
    provider: string,
    resourceType: Exclude<CricketResourceType, 'live-matches'>,
    matchId: string
  ): Promise<CacheReadResult<T> | null>;
  setResource<T>(
    provider: string,
    resourceType: Exclude<CricketResourceType, 'live-matches'>,
    matchId: string,
    data: T,
    version: number,
    ttlMs: number
  ): Promise<boolean>;
  tryAcquireFetchLock(
    provider: string,
    resourceType: Exclude<CricketResourceType, 'live-matches'>,
    matchId: string,
    ttlMs: number
  ): Promise<boolean>;
  releaseFetchLock(
    provider: string,
    resourceType: Exclude<CricketResourceType, 'live-matches'>,
    matchId: string
  ): Promise<void>;
}

/**
 * Redis-backed versioned snapshot & provider resource cache.
 * Reuses the existing ManagedRedisClient — no extra Redis connections.
 */
export class RedisCricketDataCacheStore implements CricketDataCacheStore {
  private readonly redis: ManagedRedisClient;

  constructor(redis: ManagedRedisClient) {
    this.redis = redis;
  }

  public async getSnapshot(provider: string): Promise<CacheReadResult<LiveMatchesApiResponse> | null> {
    try {
      const raw = await this.redis.get(buildSnapshotKey(provider));
      return validateEnvelope<LiveMatchesApiResponse>(raw, provider, 'live-matches');
    } catch (error) {
      console.warn(`[CricketCache] Snapshot read error: ${sanitizeRedisError(error)}`);
      return null;
    }
  }

  public async setSnapshot(
    provider: string,
    data: LiveMatchesApiResponse,
    version: number,
    ttlMs: number
  ): Promise<boolean> {
    const now = Date.now();
    const envelope: VersionedCacheEnvelope<LiveMatchesApiResponse> = {
      version,
      provider,
      resourceType: 'live-matches',
      cachedAt: new Date(now).toISOString(),
      freshUntil: new Date(now + ttlMs).toISOString(),
      data,
    };

    try {
      const result = await this.redis.eval(SET_IF_NEWER_LUA, {
        keys: [buildSnapshotKey(provider)],
        arguments: [JSON.stringify(envelope), String(version), String(ttlMs)],
      });
      return Number(result) === 1;
    } catch (error) {
      console.warn(`[CricketCache] Snapshot write error: ${sanitizeRedisError(error)}`);
      return false;
    }
  }

  public async getResource<T>(
    provider: string,
    resourceType: Exclude<CricketResourceType, 'live-matches'>,
    matchId: string
  ): Promise<CacheReadResult<T> | null> {
    try {
      const raw = await this.redis.get(buildResourceCacheKey(provider, resourceType, matchId));
      return validateEnvelope<T>(raw, provider, resourceType);
    } catch (error) {
      console.warn(`[CricketCache] Resource read error: ${sanitizeRedisError(error)}`);
      return null;
    }
  }

  public async setResource<T>(
    provider: string,
    resourceType: Exclude<CricketResourceType, 'live-matches'>,
    matchId: string,
    data: T,
    version: number,
    ttlMs: number
  ): Promise<boolean> {
    const now = Date.now();
    const envelope: VersionedCacheEnvelope<T> = {
      version,
      provider,
      resourceType,
      cachedAt: new Date(now).toISOString(),
      freshUntil: new Date(now + ttlMs).toISOString(),
      data,
    };

    try {
      const result = await this.redis.eval(SET_IF_NEWER_LUA, {
        keys: [buildResourceCacheKey(provider, resourceType, matchId)],
        arguments: [JSON.stringify(envelope), String(version), String(ttlMs)],
      });
      return Number(result) === 1;
    } catch (error) {
      console.warn(`[CricketCache] Resource write error: ${sanitizeRedisError(error)}`);
      return false;
    }
  }

  public async tryAcquireFetchLock(
    provider: string,
    resourceType: Exclude<CricketResourceType, 'live-matches'>,
    matchId: string,
    ttlMs: number
  ): Promise<boolean> {
    try {
      const res = await this.redis.set(
        buildResourceLockKey(provider, resourceType, matchId),
        '1',
        { NX: true, PX: ttlMs }
      );
      return res === 'OK';
    } catch {
      return false;
    }
  }

  public async releaseFetchLock(
    provider: string,
    resourceType: Exclude<CricketResourceType, 'live-matches'>,
    matchId: string
  ): Promise<void> {
    try {
      await this.redis.del(buildResourceLockKey(provider, resourceType, matchId));
    } catch {
      // Lock has a short TTL; safe to ignore on release failure.
    }
  }
}
