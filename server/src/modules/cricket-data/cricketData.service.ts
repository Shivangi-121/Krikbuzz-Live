import { MatchSource, MatchStatus } from '@prisma/client';
import { prisma } from '../../config/database';
import { AppError } from '../../middleware/errorHandler';
import {
  assertAndAdvanceFence,
  StaleLeaderError,
  type FencingContext,
} from '../../utils/fencing';
import type { CaptainEnrichmentService } from './captainEnrichment.service';
import type { CricketDataCacheStore, CricketResourceType } from './cricketData.cache';
import type {
  CricketDataStatusDTO,
  LiveMatchesApiResponse,
  NormalizedCommentary,
  NormalizedLiveMatch,
  NormalizedMatchDetail,
  NormalizedScorecard,
  ProviderConnectionStatus,
} from './cricketData.types';
import type { CricketDataProvider } from './providers/cricketProvider.interface';
import { ProviderRequestError } from './providers/sportmonks.provider';

export interface DemoSimulatorHooks {
  pause: () => Promise<void> | void;
  resume: () => Promise<void> | void;
}

export interface CricketDataServiceOptions {
  provider: CricketDataProvider;
  syncIntervalMs: number;
  demoHooks?: DemoSimulatorHooks;
  captainEnrichment?: CaptainEnrichmentService;
  /** Optional callback fired after each sync cycle so Socket.IO can push updates. */
  onLiveMatchesUpdated?: (payload: LiveMatchesApiResponse) => void;
  /** Set true only when PostgreSQL persistence should be attempted during sync. */
  persistToDatabase?: boolean;
  /** Returns the current fencing epoch for leader-validated match persistence. */
  getFencingContext?: () => FencingContext | null;
  /** When true, refuses unfenced database writes when no fencing context is present. */
  requireFencing?: boolean;
  /** Optional shared Redis cache store for snapshots & provider resource caching. */
  sharedCache?: CricketDataCacheStore;
  snapshotTtlMs?: number;
  detailCacheTtlMs?: number;
  scorecardCacheTtlMs?: number;
  commentaryCacheTtlMs?: number;
}

/**
 * Centralized orchestration layer for real-world cricket data.
 *
 * Responsibilities:
 * - Periodically pulls ALL live matches centrally from the configured provider.
 * - Caches the latest valid responses in memory (Redis can replace this cache later).
 * - Decides centrally between real live matches and demo fallback:
 *     1. Provider returns >= 1 live matches -> show ALL real matches, hide demo, pause simulator.
 *     2. Provider succeeds with 0 live matches -> activate demo fallback, resume simulator.
 *     3. Provider fails -> show stale cached real matches with warning (if available),
 *        otherwise return an explicit provider error state. Never fabricate real scores.
 *     4. Provider unconfigured -> report UNCONFIGURED and explicitly allow demo fallback.
 */
export class CricketDataService {
  private readonly provider: CricketDataProvider;
  private readonly syncIntervalMs: number;
  private readonly demoHooks: DemoSimulatorHooks | undefined;
  private readonly captainEnrichment: CaptainEnrichmentService | undefined;
  private readonly onLiveMatchesUpdated:
    | ((payload: LiveMatchesApiResponse) => void)
    | undefined;
  private persistToDatabase: boolean;
  private getFencingContext: (() => FencingContext | null) | undefined;
  private requireFencing: boolean;
  private sharedCache: CricketDataCacheStore | undefined;
  private snapshotTtlMs: number;
  private detailCacheTtlMs: number;
  private scorecardCacheTtlMs: number;
  private commentaryCacheTtlMs: number;
  private lastSnapshotVersion = 0;

  private providerStatus: ProviderConnectionStatus;
  private lastSuccessfulSyncAt: string | null = null;
  private lastAttemptAt: string | null = null;
  private errorMessage: string | null = null;
  private isStale = false;
  private demoFallbackActive: boolean;
  private rateLimitRemaining: number | null = null;

  private liveMatchesCache: NormalizedLiveMatch[] = [];
  private matchDetailCache = new Map<string, NormalizedMatchDetail>();
  private scorecardCache = new Map<string, NormalizedScorecard>();
  private commentaryCache = new Map<string, NormalizedCommentary>();
  private inFlightResources = new Map<string, Promise<unknown>>();
  private syncInFlight: Promise<void> | null = null;

  constructor(options: CricketDataServiceOptions) {
    this.provider = options.provider;
    this.syncIntervalMs = options.syncIntervalMs;
    this.demoHooks = options.demoHooks;
    this.captainEnrichment = options.captainEnrichment;
    this.onLiveMatchesUpdated = options.onLiveMatchesUpdated;
    this.persistToDatabase = options.persistToDatabase ?? false;
    this.getFencingContext = options.getFencingContext;
    this.requireFencing = options.requireFencing ?? false;
    this.sharedCache = options.sharedCache;
    this.snapshotTtlMs = options.snapshotTtlMs ?? 90_000;
    this.detailCacheTtlMs = options.detailCacheTtlMs ?? 30_000;
    this.scorecardCacheTtlMs = options.scorecardCacheTtlMs ?? 20_000;
    this.commentaryCacheTtlMs = options.commentaryCacheTtlMs ?? 15_000;

    if (this.provider.isConfigured()) {
      this.providerStatus = 'HEALTHY';
      this.demoFallbackActive = false;
    } else {
      this.providerStatus = 'UNCONFIGURED';
      this.demoFallbackActive = true;
      this.errorMessage =
        'No cricket data API credentials configured. Set CRICKET_API_TOKEN in server/.env to enable real live matches.';
    }
  }

  public setDatabasePersistence(enabled: boolean): void {
    this.persistToDatabase = enabled;
  }

  public setFencingProvider(
    getFencingContext: (() => FencingContext | null) | undefined,
    requireFencing: boolean
  ): void {
    this.getFencingContext = getFencingContext;
    this.requireFencing = requireFencing;
  }

  public setSharedCache(
    cache: CricketDataCacheStore | undefined,
    ttls?: {
      snapshotTtlMs?: number;
      detailCacheTtlMs?: number;
      scorecardCacheTtlMs?: number;
      commentaryCacheTtlMs?: number;
    }
  ): void {
    this.sharedCache = cache;
    if (ttls?.snapshotTtlMs) this.snapshotTtlMs = ttls.snapshotTtlMs;
    if (ttls?.detailCacheTtlMs) this.detailCacheTtlMs = ttls.detailCacheTtlMs;
    if (ttls?.scorecardCacheTtlMs) this.scorecardCacheTtlMs = ttls.scorecardCacheTtlMs;
    if (ttls?.commentaryCacheTtlMs) this.commentaryCacheTtlMs = ttls.commentaryCacheTtlMs;
  }

  /**
   * Hydrates the latest normalized live-match snapshot from shared Redis cache.
   * Allows newly started non-leader instances to serve live data immediately without
   * waiting for the next polling interval.
   */
  public async hydrateSnapshotFromCache(): Promise<boolean> {
    if (!this.sharedCache) return false;
    const cached = await this.sharedCache.getSnapshot(this.provider.name);
    if (!cached) return false;

    const { envelope, isFresh } = cached;
    if (envelope.version < this.lastSnapshotVersion) {
      return false;
    }

    this.lastSnapshotVersion = envelope.version;
    const snap = envelope.data;
    this.liveMatchesCache = snap.matches;
    this.lastSuccessfulSyncAt = snap.lastSuccessfulSyncAt;
    this.demoFallbackActive = snap.demoFallbackActive;
    this.providerStatus = snap.providerStatus;
    this.errorMessage = snap.errorMessage;
    // Never represent an expired snapshot as fresh.
    this.isStale = !isFresh || snap.isStale;
    return true;
  }

  /**
   * Returns the latest live-match response, consulting shared Redis cache when configured.
   */
  public async getSharedLiveMatchesResponse(): Promise<LiveMatchesApiResponse> {
    if (this.sharedCache) {
      await this.hydrateSnapshotFromCache();
    }
    return this.getLiveMatchesResponse();
  }

  /**
   * Executes one centralized sync cycle (single-flight protected).
   */
  public async syncLiveMatches(): Promise<void> {
    if (this.syncInFlight) {
      return this.syncInFlight;
    }

    this.syncInFlight = this.executeSync().finally(() => {
      this.syncInFlight = null;
    });

    return this.syncInFlight;
  }

  private async executeSync(): Promise<void> {
    this.lastAttemptAt = new Date().toISOString();

    if (!this.provider.isConfigured()) {
      this.providerStatus = 'UNCONFIGURED';
      this.demoFallbackActive = true;
      this.isStale = false;
      this.errorMessage =
        'No cricket data API credentials configured. Set CRICKET_API_TOKEN in server/.env to enable real live matches.';
      await this.demoHooks?.resume();
      return;
    }

    try {
      const result = await this.provider.fetchLiveMatches();
      this.rateLimitRemaining = result.rateLimitRemaining;
      this.lastSuccessfulSyncAt = new Date().toISOString();
      this.errorMessage = null;
      this.isStale = false;
      this.providerStatus = 'HEALTHY';

      // Strictly keep ONLY active LIVE matches in the live listing.
      const onlyLive = result.data.filter((match) => match.status === 'LIVE');
      this.liveMatchesCache = onlyLive;

      if (onlyLive.length > 0) {
        this.demoFallbackActive = false;
        await this.demoHooks?.pause();

        if (this.persistToDatabase) {
          const fencing = this.getFencingContext?.() ?? null;
          if (this.requireFencing && !fencing) {
            console.warn(
              '[CricketData] Fencing context unavailable; refusing unfenced match persistence.'
            );
            return;
          }
          const committed = await this.persistMatchesSafely(onlyLive, fencing ?? undefined);
          if (!committed) {
            return;
          }
        }
      } else {
        // Provider succeeded with zero currently live matches -> allow demo fallback.
        this.demoFallbackActive = true;
        await this.demoHooks?.resume();
      }
    } catch (error) {
      const isRateLimited = error instanceof ProviderRequestError && error.isRateLimited;
      this.providerStatus = isRateLimited ? 'RATE_LIMITED' : 'ERROR';
      this.errorMessage =
        error instanceof ProviderRequestError
          ? error.message
          : 'Unable to synchronize live cricket matches right now.';

      if (this.liveMatchesCache.length > 0) {
        // Keep last valid real matches with an explicit stale indicator.
        // Do NOT silently replace real matches with demo scores.
        this.isStale = true;
        this.demoFallbackActive = false;
      } else {
        this.isStale = false;
        this.demoFallbackActive = false;
      }
    }

    const response = this.getLiveMatchesResponse();
    if (this.sharedCache && this.providerStatus === 'HEALTHY') {
      const version = Math.max(Date.now(), this.lastSnapshotVersion + 1);
      this.lastSnapshotVersion = version;
      await this.sharedCache.setSnapshot(
        this.provider.name,
        response,
        version,
        this.snapshotTtlMs
      );
    }
    this.onLiveMatchesUpdated?.(response);
  }

  /**
   * Persists normalized live matches atomically inside PostgreSQL.
   * When `fencing` is provided, rejects stale leaders transactionally before upserting.
   * Returns false if rejected as a stale leader so callers do not broadcast stale data.
   */
  public async persistMatchesSafely(
    matches: NormalizedLiveMatch[],
    fencing?: FencingContext
  ): Promise<boolean> {
    if (this.requireFencing && !fencing) {
      console.warn(
        '[CricketData] Fencing context missing; refusing unfenced provider snapshot write.'
      );
      return false;
    }

    try {
      await prisma.$transaction(async (tx) => {
        if (fencing) {
          await assertAndAdvanceFence(tx, fencing);
        }

        for (const match of matches) {
          await tx.match.upsert({
            where: {
              provider_externalId: {
                provider: match.provider,
                externalId: match.externalId,
              },
            },
            create: {
              title: match.title,
              teamA: match.teamA.name,
              teamB: match.teamB.name,
              status: MatchStatus.LIVE,
              venue: match.venue ?? 'TBD',
              currentInnings: match.currentInnings,
              source: MatchSource.PROVIDER,
              provider: match.provider,
              externalId: match.externalId,
              tournament: match.tournament,
              format: match.format,
              statusText: match.statusText,
              lastSyncedAt: new Date(match.lastSyncedAt),
            },
            update: {
              title: match.title,
              teamA: match.teamA.name,
              teamB: match.teamB.name,
              status: MatchStatus.LIVE,
              venue: match.venue ?? 'TBD',
              currentInnings: match.currentInnings,
              tournament: match.tournament,
              format: match.format,
              statusText: match.statusText,
              lastSyncedAt: new Date(match.lastSyncedAt),
            },
          });
        }
      });
      return true;
    } catch (error) {
      if (error instanceof StaleLeaderError) {
        console.warn(`[CricketData] ${error.message}. Snapshot discarded.`);
        return false;
      }
      const reason =
        error instanceof Error ? error.message.split('\n').filter(Boolean).pop() : String(error);
      console.warn(`[CricketData] Skipped fenced DB snapshot upsert: ${reason}`);
      return true;
    }
  }

  public getStatus(): CricketDataStatusDTO {
    return {
      provider: this.provider.name,
      providerStatus: this.providerStatus,
      credentialsConfigured: this.provider.isConfigured(),
      lastSuccessfulSyncAt: this.lastSuccessfulSyncAt,
      lastAttemptAt: this.lastAttemptAt,
      liveMatchCount: this.liveMatchesCache.length,
      demoFallbackActive: this.demoFallbackActive,
      isStale: this.isStale,
      syncIntervalMs: this.syncIntervalMs,
      errorMessage: this.errorMessage,
      rateLimitRemaining: this.rateLimitRemaining,
    };
  }

  public getLiveMatchesResponse(): LiveMatchesApiResponse {
    let source: LiveMatchesApiResponse['source'];

    if (this.liveMatchesCache.length > 0 && !this.isStale) {
      source = 'provider';
    } else if (this.liveMatchesCache.length > 0 && this.isStale) {
      source = 'stale_provider';
    } else if (this.demoFallbackActive) {
      source = 'demo_fallback';
    } else {
      source = 'error';
    }

    const matchSource: LiveMatchesApiResponse['matchSource'] =
      this.liveMatchesCache.length > 0 ? 'LIVE_PROVIDER' : 'DEMO_SIMULATOR';

    return {
      matchSource,
      source,
      providerStatus: this.providerStatus,
      demoFallbackActive: this.demoFallbackActive,
      isStale: this.isStale,
      lastSuccessfulSyncAt: this.lastSuccessfulSyncAt,
      errorMessage: this.errorMessage,
      // Never mix demo match into the real live matches array.
      matches: this.liveMatchesCache,
    };
  }

  private async fetchWithCache<T>(
    resourceType: Exclude<CricketResourceType, 'live-matches'>,
    externalId: string,
    ttlMs: number,
    localCache: Map<string, T>,
    fetcher: () => Promise<T | null>,
    notFoundMessage: string,
    fallbackErrorMessage: string
  ): Promise<T> {
    if (!this.provider.isConfigured()) {
      throw new AppError(
        'Cricket data provider credentials are not configured on the server',
        503
      );
    }

    const flightKey = `${this.provider.name}:${resourceType}:${externalId}`;

    // 1. Check shared Redis cache first (fresh hit avoids upstream call entirely).
    if (this.sharedCache) {
      const cached = await this.sharedCache.getResource<T>(
        this.provider.name,
        resourceType,
        externalId
      );
      if (cached && cached.isFresh) {
        localCache.set(externalId, cached.envelope.data);
        return cached.envelope.data;
      }
    }

    // 2. In-process single-flight request coalescing.
    const existingFlight = this.inFlightResources.get(flightKey) as Promise<T> | undefined;
    if (existingFlight) {
      return existingFlight;
    }

    const task = (async (): Promise<T> => {
      let lockHeld = false;
      if (this.sharedCache) {
        lockHeld = await this.sharedCache.tryAcquireFetchLock(
          this.provider.name,
          resourceType,
          externalId,
          5_000
        );
        if (!lockHeld) {
          // Another pod is fetching right now — wait briefly and re-read shared cache.
          await new Promise((r) => setTimeout(r, 150));
          const sharedAfterWait = await this.sharedCache.getResource<T>(
            this.provider.name,
            resourceType,
            externalId
          );
          if (sharedAfterWait && sharedAfterWait.isFresh) {
            localCache.set(externalId, sharedAfterWait.envelope.data);
            return sharedAfterWait.envelope.data;
          }
        }
      }

      try {
        const data = await fetcher();
        if (!data) {
          throw new AppError(notFoundMessage, 404);
        }

        localCache.set(externalId, data);
        if (this.sharedCache) {
          await this.sharedCache.setResource(
            this.provider.name,
            resourceType,
            externalId,
            data,
            Date.now(),
            ttlMs
          );
        }
        return data;
      } catch (error) {
        // Never cache failed provider responses as successful data.
        if (error instanceof AppError) throw error;
        const staleLocal = localCache.get(externalId);
        if (staleLocal) return staleLocal;
        if (this.sharedCache) {
          const staleShared = await this.sharedCache.getResource<T>(
            this.provider.name,
            resourceType,
            externalId
          );
          if (staleShared) return staleShared.envelope.data;
        }
        if (error instanceof ProviderRequestError) {
          throw new AppError(error.message, error.isRateLimited ? 429 : 502);
        }
        throw new AppError(fallbackErrorMessage, 502);
      } finally {
        if (lockHeld && this.sharedCache) {
          await this.sharedCache.releaseFetchLock(
            this.provider.name,
            resourceType,
            externalId
          );
        }
      }
    })();

    this.inFlightResources.set(flightKey, task);
    try {
      return await task;
    } finally {
      this.inFlightResources.delete(flightKey);
    }
  }

  public async getMatchDetails(externalId: string): Promise<NormalizedMatchDetail> {
    return this.fetchWithCache<NormalizedMatchDetail>(
      'detail',
      externalId,
      this.detailCacheTtlMs,
      this.matchDetailCache,
      async () => {
        const result = await this.provider.fetchMatchDetails(externalId);
        this.rateLimitRemaining = result.rateLimitRemaining;
        if (!result.data) return null;
        return this.captainEnrichment
          ? await this.captainEnrichment.enrichMatchDetail(result.data)
          : result.data;
      },
      `Match not found: ${externalId}`,
      'Unable to load match details from provider'
    );
  }

  public async getScorecard(externalId: string): Promise<NormalizedScorecard> {
    return this.fetchWithCache<NormalizedScorecard>(
      'scorecard',
      externalId,
      this.scorecardCacheTtlMs,
      this.scorecardCache,
      async () => {
        const result = await this.provider.fetchScorecard(externalId);
        this.rateLimitRemaining = result.rateLimitRemaining;
        return result.data;
      },
      `Scorecard not found for match: ${externalId}`,
      'Unable to load scorecard from provider'
    );
  }

  public async getCommentary(externalId: string): Promise<NormalizedCommentary> {
    return this.fetchWithCache<NormalizedCommentary>(
      'commentary',
      externalId,
      this.commentaryCacheTtlMs,
      this.commentaryCache,
      async () => {
        const result = await this.provider.fetchCommentary(externalId);
        this.rateLimitRemaining = result.rateLimitRemaining;
        return result.data;
      },
      `Commentary not found for match: ${externalId}`,
      'Unable to load commentary from provider'
    );
  }
}
