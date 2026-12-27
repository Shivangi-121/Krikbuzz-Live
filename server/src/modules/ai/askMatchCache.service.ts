import { randomUUID } from 'crypto';
import type { ManagedRedisClient } from '../../config/redis';
import { sanitizeRedisError } from '../../config/redis';
import type { AskTheMatchResponse, VerifiedMatchFacts } from './ai.types';
import {
  buildAskCacheKey,
  buildAskIndexKey,
  buildAskLockKey,
  buildContextFingerprint,
  classifyQuestionCategory,
  findBestSimilarCandidate,
  hashShort,
  normalizeQuestion,
  SIMILARITY_THRESHOLD,
  type AskQuestionCategory,
} from './askMatchCache.utils';

export interface CachedAskEntry {
  originalQuestion: string;
  normalizedQuestion: string;
  answer: string;
  matchId: string;
  contextFingerprint: string;
  category: AskQuestionCategory;
  provider?: 'groq' | 'gemini' | null;
  fallbackUsed?: boolean;
  model: string | null;
  source: 'verified_match_data';
  createdAt: string;
  expiresAt: string;
  snapshotVersion: string;
}

export interface AskCacheStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  getIndex(indexKey: string): Promise<Record<string, string>>;
  setIndexEntry(
    indexKey: string,
    questionHash: string,
    normalizedQuestion: string,
    ttlSeconds: number
  ): Promise<void>;
  acquireLock(lockKey: string, token: string, ttlMs: number): Promise<boolean>;
  releaseLock(lockKey: string, token: string): Promise<boolean>;
}

const RELEASE_LOCK_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
else
  return 0
end
`;

/**
 * Production Redis-backed Ask cache store reusing the existing `ManagedRedisClient`.
 * Lock release uses atomic compare-and-delete Lua so a worker never deletes another worker's lock.
 */
export class RedisAskMatchCacheStore implements AskCacheStore {
  private readonly redis: ManagedRedisClient;

  constructor(redis: ManagedRedisClient) {
    this.redis = redis;
  }

  public async get(key: string): Promise<string | null> {
    return this.redis.get(key);
  }

  public async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.redis.set(key, value, { EX: Math.max(1, Math.floor(ttlSeconds)) });
  }

  public async getIndex(indexKey: string): Promise<Record<string, string>> {
    return this.redis.hGetAll(indexKey);
  }

  public async setIndexEntry(
    indexKey: string,
    questionHash: string,
    normalizedQuestion: string,
    ttlSeconds: number
  ): Promise<void> {
    await this.redis.hSet(indexKey, questionHash, normalizedQuestion);
    await this.redis.expire(indexKey, Math.max(1, Math.floor(ttlSeconds)));
  }

  public async acquireLock(lockKey: string, token: string, ttlMs: number): Promise<boolean> {
    const result = await this.redis.set(lockKey, token, {
      NX: true,
      PX: Math.max(100, Math.floor(ttlMs)),
    });
    return result === 'OK';
  }

  public async releaseLock(lockKey: string, token: string): Promise<boolean> {
    const result = await this.redis.eval(RELEASE_LOCK_LUA, {
      keys: [lockKey],
      arguments: [token],
    });
    return Number(result) === 1;
  }
}

export interface AskMatchCacheConfig {
  store: AskCacheStore;
  liveStateTtlSeconds?: number;
  stableTtlSeconds?: number;
  lockTtlMs?: number;
  lockWaitMs?: number;
  lockPollMs?: number;
  similarityThreshold?: number;
}

export type AskCacheEventName =
  | 'cacheHit'
  | 'cacheMiss'
  | 'semanticCacheHit'
  | 'singleFlightWait'
  | 'groqCall'
  | 'cacheWrite'
  | 'cacheInvalidation'
  | 'cacheError';

export interface AskCacheExecutionResult {
  response: AskTheMatchResponse;
  cacheStatus: 'exact_hit' | 'semantic_hit' | 'single_flight_hit' | 'miss' | 'bypass';
  groqCalled: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseCachedEntry(raw: string | null): CachedAskEntry | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CachedAskEntry>;
    if (
      typeof parsed.answer === 'string' &&
      parsed.answer.trim().length > 0 &&
      typeof parsed.matchId === 'string' &&
      typeof parsed.contextFingerprint === 'string' &&
      typeof parsed.expiresAt === 'string'
    ) {
      if (Date.parse(parsed.expiresAt) <= Date.now()) {
        return null;
      }
      return parsed as CachedAskEntry;
    }
    return null;
  } catch {
    return null;
  }
}

function logCacheEvent(
  event: AskCacheEventName,
  meta: {
    matchId: string;
    category: AskQuestionCategory;
    keyHash: string;
    detail?: string;
  }
): void {
  const parts = [
    '[AskCache]',
    `event=${event}`,
    `matchId=${meta.matchId}`,
    `category=${meta.category}`,
    `keyHash=${meta.keyHash}`,
  ];
  if (meta.detail) parts.push(`detail=${meta.detail}`);
  console.log(parts.join(' '));
}

/**
 * Production-grade Redis-backed semantic response cache + distributed single-flight coordinator
 * for Ask the Match.
 *
 * - Exact normalized cache checked first, then conservative local similarity match.
 * - Distributed `SET NX PX` lock ensures concurrent identical requests call Groq only once.
 * - Atomic Lua compare-and-delete prevents deleting another worker's lock.
 * - Never caches errors, 429s, empty responses, or non-AI fallbacks.
 * - Never crashes Ask the Match if Redis becomes unavailable.
 */
export class AskMatchCacheService {
  private readonly store: AskCacheStore;
  private readonly liveStateTtlSeconds: number;
  private readonly stableTtlSeconds: number;
  private readonly lockTtlMs: number;
  private readonly lockWaitMs: number;
  private readonly lockPollMs: number;
  private readonly similarityThreshold: number;

  constructor(config: AskMatchCacheConfig) {
    this.store = config.store;
    this.liveStateTtlSeconds = config.liveStateTtlSeconds ?? 90;
    this.stableTtlSeconds = config.stableTtlSeconds ?? 1800;
    this.lockTtlMs = config.lockTtlMs ?? 12_000;
    this.lockWaitMs = config.lockWaitMs ?? 6_000;
    this.lockPollMs = config.lockPollMs ?? 120;
    this.similarityThreshold = config.similarityThreshold ?? SIMILARITY_THRESHOLD;
  }

  public async getOrCompute(
    question: string,
    facts: VerifiedMatchFacts,
    compute: () => Promise<AskTheMatchResponse>
  ): Promise<AskCacheExecutionResult> {
    const category = classifyQuestionCategory(question);
    const normalized = normalizeQuestion(question);
    const questionHash = hashShort(normalized || question.toLowerCase().trim(), 16);
    const contextFingerprint = buildContextFingerprint(facts, category);
    const cacheKey = buildAskCacheKey(facts.matchId, contextFingerprint, questionHash);
    const indexKey = buildAskIndexKey(facts.matchId, contextFingerprint);
    const lockKey = buildAskLockKey(cacheKey);
    const ttlSeconds =
      category === 'live_state' ? this.liveStateTtlSeconds : this.stableTtlSeconds;
    const keyHash = hashShort(cacheKey, 12);

    const logMeta = { matchId: facts.matchId, category, keyHash };

    // 1. Exact cache lookup + conservative similarity lookup
    try {
      const exactRaw = await this.store.get(cacheKey);
      const exact = parseCachedEntry(exactRaw);
      if (exact) {
        logCacheEvent('cacheHit', logMeta);
        return {
          response: {
            answer: exact.answer,
            source: exact.source,
            aiUsed: true,
            model: exact.model,
            provider: exact.provider ?? null,
            fallbackUsed: Boolean(exact.fallbackUsed),
            cacheHit: true,
          },
          cacheStatus: 'exact_hit',
          groqCalled: false,
        };
      }

      const index = await this.store.getIndex(indexKey);
      const candidates = Object.entries(index).map(([h, norm]) => ({
        questionHash: h,
        normalizedQuestion: norm,
      }));
      if (candidates.length > 0) {
        const similar = findBestSimilarCandidate(
          normalized,
          candidates,
          this.similarityThreshold
        );
        if (similar) {
          const candidateKey = buildAskCacheKey(
            facts.matchId,
            contextFingerprint,
            similar.questionHash
          );
          const candidateEntry = parseCachedEntry(await this.store.get(candidateKey));
          if (candidateEntry) {
            logCacheEvent('semanticCacheHit', {
              ...logMeta,
              detail: `sim=${similar.similarity.toFixed(2)}`,
            });
            return {
              response: {
                answer: candidateEntry.answer,
                source: candidateEntry.source,
                aiUsed: true,
                model: candidateEntry.model,
                provider: candidateEntry.provider ?? null,
                fallbackUsed: Boolean(candidateEntry.fallbackUsed),
                cacheHit: true,
              },
              cacheStatus: 'semantic_hit',
              groqCalled: false,
            };
          }
        }
      }
    } catch (error) {
      logCacheEvent('cacheError', {
        ...logMeta,
        detail: `read:${sanitizeRedisError(error)}`,
      });
      // Redis read outage: fall through directly to Groq without crashing.
      logCacheEvent('groqCall', logMeta);
      const response = await compute();
      return { response, cacheStatus: 'bypass', groqCalled: true };
    }

    logCacheEvent('cacheMiss', logMeta);

    // 2. Distributed single-flight lock to prevent concurrent duplicate Groq calls
    const lockToken = randomUUID();
    let acquired = false;
    try {
      acquired = await this.store.acquireLock(lockKey, lockToken, this.lockTtlMs);
    } catch (error) {
      logCacheEvent('cacheError', {
        ...logMeta,
        detail: `lock:${sanitizeRedisError(error)}`,
      });
      logCacheEvent('groqCall', logMeta);
      const response = await compute();
      return { response, cacheStatus: 'bypass', groqCalled: true };
    }

    if (!acquired) {
      logCacheEvent('singleFlightWait', logMeta);
      const deadline = Date.now() + this.lockWaitMs;
      while (Date.now() < deadline) {
        await sleep(this.lockPollMs);
        try {
          const entry = parseCachedEntry(await this.store.get(cacheKey));
          if (entry) {
            logCacheEvent('cacheHit', { ...logMeta, detail: 'after_single_flight' });
            return {
              response: {
                answer: entry.answer,
                source: entry.source,
                aiUsed: true,
                model: entry.model,
                provider: entry.provider ?? null,
                fallbackUsed: Boolean(entry.fallbackUsed),
                cacheHit: true,
              },
              cacheStatus: 'single_flight_hit',
              groqCalled: false,
            };
          }
        } catch {
          break;
        }
      }
      // Bounded wait elapsed without cached result — compute cleanly to avoid deadlock.
      logCacheEvent('groqCall', { ...logMeta, detail: 'after_wait_timeout' });
      const response = await compute();
      return { response, cacheStatus: 'miss', groqCalled: true };
    }

    try {
      // Recheck Redis right after acquiring the single-flight lock (prevents race duplicate calls).
      try {
        const rechecked = parseCachedEntry(await this.store.get(cacheKey));
        if (rechecked) {
          logCacheEvent('cacheHit', { ...logMeta, detail: 'after_lock_recheck' });
          return {
            response: {
              answer: rechecked.answer,
              source: rechecked.source,
              aiUsed: true,
              model: rechecked.model,
              provider: rechecked.provider ?? null,
              fallbackUsed: Boolean(rechecked.fallbackUsed),
              cacheHit: true,
            },
            cacheStatus: 'exact_hit',
            groqCalled: false,
          };
        }
      } catch {
        // Proceed to compute if recheck fails.
      }

      logCacheEvent('groqCall', logMeta);
      const response = await compute();

      // Never cache failed, empty, or non-AI fallback answers.
      if (response.aiUsed && response.answer.trim().length > 0) {
        const now = Date.now();
        const entry: CachedAskEntry = {
          originalQuestion: question.trim().slice(0, 300),
          normalizedQuestion: normalized,
          answer: response.answer,
          matchId: facts.matchId,
          contextFingerprint,
          category,
          provider: response.provider ?? null,
          fallbackUsed: Boolean(response.fallbackUsed),
          model: response.model,
          source: response.source,
          createdAt: new Date(now).toISOString(),
          expiresAt: new Date(now + ttlSeconds * 1000).toISOString(),
          snapshotVersion: contextFingerprint,
        };

        try {
          await this.store.set(cacheKey, JSON.stringify(entry), ttlSeconds);
          await this.store.setIndexEntry(indexKey, questionHash, normalized, ttlSeconds);
          logCacheEvent('cacheWrite', { ...logMeta, detail: `ttl=${ttlSeconds}s` });
        } catch (error) {
          logCacheEvent('cacheError', {
            ...logMeta,
            detail: `write:${sanitizeRedisError(error)}`,
          });
        }
      }

      return { response, cacheStatus: 'miss', groqCalled: true };
    } finally {
      try {
        await this.store.releaseLock(lockKey, lockToken);
      } catch (error) {
        logCacheEvent('cacheError', {
          ...logMeta,
          detail: `unlock:${sanitizeRedisError(error)}`,
        });
      }
    }
  }
}
