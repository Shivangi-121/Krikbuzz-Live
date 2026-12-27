import { randomBytes } from 'crypto';
import http from 'http';
import { createApp } from './app';
import { connectDatabase, disconnectDatabase, prisma } from './config/database';
import { env } from './config/env';
import {
  connectRedisBundle,
  sanitizeRedisError,
  type RedisConnectionBundle,
} from './config/redis';
import {
  AskMatchCacheService,
  RedisAskMatchCacheStore,
} from './modules/ai/askMatchCache.service';
import { GroqClient } from './modules/ai/groq.client';
import { PrismaBallCommentaryRepository } from './modules/commentary/commentary.repository';
import { CommentaryEngineService } from './modules/commentary/commentaryEngine.service';
import { GeminiCommentaryClient } from './modules/commentary/geminiCommentary.client';
import {
  buildVerifiedMatchFacts,
  buildVerifiedMatchFactsFromDb,
  MatchAssistantService,
} from './modules/ai/matchAssistant.service';
import { AuthService } from './modules/auth/auth.service';
import { PrismaUserRepository } from './modules/auth/prismaUser.repository';
import {
  ensureDemoMatchExists,
  getBallsSince,
  recordBallForMatch,
} from './modules/balls/ball.service';
import { ChatService } from './modules/chat/chat.service';
import {
  InMemoryChatRateLimiter,
  RedisChatRateLimiter,
} from './modules/chat/chatRateLimiter';
import {
  InMemorySlidingWindowRateLimiter,
  RedisSlidingWindowRateLimiter,
} from './utils/rateLimiter';
import { PrismaChatRepository } from './modules/chat/prismaChat.repository';
import { CaptainEnrichmentService } from './modules/cricket-data/captainEnrichment.service';
import { RedisCricketDataCacheStore } from './modules/cricket-data/cricketData.cache';
import { settleCompletedOverFromPersistedBalls } from './modules/predictions/overSettlement';
import { PredictionReconciliationScheduler } from './modules/predictions/predictionReconciliation';
import { PredictionService } from './modules/predictions/prediction.service';
import { PrismaPredictionRepository } from './modules/predictions/prismaPrediction.repository';
import { generateDeliveryOutcome } from './simulator/outcomeGenerator';
import { CricketDataScheduler } from './modules/cricket-data/cricketData.scheduler';
import { CricketDataService } from './modules/cricket-data/cricketData.service';
import type { CricketDataProvider } from './modules/cricket-data/providers/cricketProvider.interface';
import { SportmonksProvider } from './modules/cricket-data/providers/sportmonks.provider';
import { SportScoreProvider } from './modules/cricket-data/providers/sportscore.provider';
import { PrismaEnrichmentCacheStore } from './modules/player-enrichment/enrichmentCache.store';
import { GeminiSearchClient } from './modules/player-enrichment/gemini.client';
import { GroqResearchClient } from './modules/player-enrichment/groqResearch.client';
import { PlayerResearchService } from './modules/player-enrichment/playerResearch.service';
import type { WebResearchClient } from './modules/player-enrichment/researchClient.interface';
import { AppError } from './middleware/errorHandler';
import { assertAndAdvanceFence } from './utils/fencing';
import { createGracefulShutdown } from './utils/shutdown';
import { BallSimulator } from './simulator/ballSimulator';
import {
  LeaderElector,
  RedisLeaderLeaseStore,
} from './simulator/leaderElection';
import { SocketHub } from './websocket/socketHub';

const groqClient = new GroqClient({
  apiKey: env.GROQ_API_KEY,
  baseUrl: env.GROQ_API_BASE_URL,
  model: env.GROQ_MODEL,
  timeoutMs: env.GROQ_TIMEOUT_MS,
});

const researchClient: WebResearchClient =
  env.PLAYER_ENRICHMENT_PROVIDER === 'groq'
    ? new GroqResearchClient({
        apiKey: env.GROQ_RESEARCH_API_KEY,
        model: env.GROQ_RESEARCH_MODEL,
        timeoutMs: env.GEMINI_TIMEOUT_MS,
      })
    : new GeminiSearchClient({
        apiKey: env.GEMINI_API_KEY,
        model: env.GEMINI_MODEL,
        timeoutMs: env.GEMINI_TIMEOUT_MS,
      });

const enrichmentCacheStore = new PrismaEnrichmentCacheStore(false);

const playerResearchService = new PlayerResearchService({
  researchClient,
  cacheStore: enrichmentCacheStore,
  cacheTtlMs: env.PLAYER_ENRICHMENT_CACHE_TTL_MS,
  requestDelayMs: env.PLAYER_ENRICHMENT_REQUEST_DELAY_MS,
  cooldownBaseMs: env.PLAYER_ENRICHMENT_COOLDOWN_BASE_MS,
});

const geminiCommentaryClient = new GeminiCommentaryClient({
  apiKey: env.GEMINI_API_KEY,
  model: env.GEMINI_MODEL,
  timeoutMs: env.GEMINI_TIMEOUT_MS,
});
const matchAssistantService = new MatchAssistantService(groqClient, geminiCommentaryClient);

let socketHub: SocketHub | null = null;
let leaderElector: LeaderElector | null = null;
let cricketSyncLeaderElector: LeaderElector | null = null;
let reconcileLeaderElector: LeaderElector | null = null;
let requireLeaderElection = false;
let predictionServiceRef: PredictionService | null = null;

// Dedicated Gemini AI live commentary engine (strictly separated from Groq Ask the Match).
// Demo AI commentary is DISABLED by default (`DEMO_AI_COMMENTARY_ENABLED=false`).
const commentaryEngine = new CommentaryEngineService({
  client: geminiCommentaryClient,
  repository: new PrismaBallCommentaryRepository(),
  enabled: env.COMMENTARY_AI_ENABLED,
  language: env.COMMENTARY_LANGUAGE,
  policy: env.COMMENTARY_POLICY,
  demoEnabled: env.DEMO_AI_COMMENTARY_ENABLED,
  maxConcurrency: env.COMMENTARY_MAX_CONCURRENCY,
  maxQueueSize: env.COMMENTARY_MAX_QUEUE_SIZE,
  maxPerMatch: env.COMMENTARY_MAX_PER_MATCH,
  canProcess: () => !requireLeaderElection || Boolean(leaderElector?.leader),
  getFencingContext: () => leaderElector?.getFencingContext() ?? null,
  onCommentaryPersisted: (record) => {
    socketHub?.broadcastAICommentary(
      record.matchId,
      record,
      record.matchId === env.SIMULATOR_MATCH_ID ? 'DEMO_SIMULATOR' : 'LIVE_PROVIDER'
    );
  },
});

const simulator = new BallSimulator({
  matchId: env.SIMULATOR_MATCH_ID,
  intervalMs: env.SIMULATOR_INTERVAL_MS,
  maxLegalBalls: env.MATCH_MAX_LEGAL_BALLS,
  cycleOnComplete: true,
  ensureMatchExists: () => ensureDemoMatchExists(env.SIMULATOR_MATCH_ID),
  canExecuteTick: () => !requireLeaderElection || Boolean(leaderElector?.leader),
  getFencingContext: () => leaderElector?.getFencingContext() ?? null,
  get requireFencing() {
    return requireLeaderElection;
  },
  onBallPersisted: (result) => {
    socketHub?.broadcastDemoBall(env.SIMULATOR_MATCH_ID, result);
    // Automatic idempotent over settlement strictly from persisted balls.
    if (predictionServiceRef && (result.isEndOfOver || result.isInningsCompleted)) {
      void settleCompletedOverFromPersistedBalls(
        predictionServiceRef,
        env.SIMULATOR_MATCH_ID,
        result.ball.inningsNumber,
        result.ball.overNumber,
        { allowPartialInningsEnd: result.isInningsCompleted }
      ).catch((err: unknown) => {
        console.error(
          '[Predictions] Over settlement error:',
          err instanceof Error ? err.message : String(err)
        );
      });
    }
    // Route demo balls to Gemini commentary ONLY when explicitly enabled
    // (`DEMO_AI_COMMENTARY_ENABLED=true`). Never consumes Groq Ask the Match quota.
    if (env.DEMO_AI_COMMENTARY_ENABLED) {
      const extraType =
        result.ball.extraType === 'WIDE' ||
        result.ball.extraType === 'NO_BALL' ||
        result.ball.extraType === 'BYE' ||
        result.ball.extraType === 'LEG_BYE'
          ? result.ball.extraType
          : null;
      commentaryEngine.enqueueVerifiedDelivery(
        {
          matchId: env.SIMULATOR_MATCH_ID,
          externalMatchId: null,
          inningsNumber: result.ball.inningsNumber,
          overNumber: result.ball.overNumber,
          ballNumber: result.ball.ballInOver,
          providerDeliveryId: null,
          battingTeam: result.innings.battingTeam,
          bowlingTeam: result.innings.bowlingTeam,
          batter: null,
          bowler: null,
          batsmanRuns: result.ball.batsmanRuns,
          extraRuns: result.ball.extraRuns,
          extraType,
          isWicket: result.ball.isWicket,
          wicketType: result.ball.wicketType,
          isEndOfOver: result.isEndOfOver,
          eventTimestamp: new Date().toISOString(),
          sourceProvider: 'demo_simulator',
          seq: result.ball.seq,
        },
        { isDemo: true }
      );
    }
  },
});

let dbConnected = false;

const cricketProvider: CricketDataProvider =
  env.CRICKET_DATA_PROVIDER === 'sportscore'
    ? new SportScoreProvider({
        baseUrl: env.SPORTSCORE_API_BASE_URL,
        apiKey: env.SPORTSCORE_API_KEY,
        timeoutMs: env.CRICKET_API_TIMEOUT_MS,
      })
    : new SportmonksProvider({
        baseUrl: env.CRICKET_API_BASE_URL,
        apiToken: env.CRICKET_API_TOKEN,
        timeoutMs: env.CRICKET_API_TIMEOUT_MS,
      });

const captainEnrichmentService = new CaptainEnrichmentService({
  baseUrl: env.CRICKET_API_BASE_URL,
  apiToken: env.CRICKET_API_TOKEN,
  timeoutMs: env.CRICKET_API_TIMEOUT_MS,
});

const cricketDataService = new CricketDataService({
  provider: cricketProvider,
  syncIntervalMs: env.CRICKET_SYNC_INTERVAL_MS,
  captainEnrichment: captainEnrichmentService,
  onLiveMatchesUpdated: (payload) => {
    socketHub?.broadcastLiveMatches(payload);
  },
  persistToDatabase: false,
  // Real SportScore matches stay completely separate from the always-live `demo` match.
  // We intentionally do not attach `demoHooks` so `demo` never pauses when real matches are live.
});

const cricketScheduler = new CricketDataScheduler(cricketDataService, env.CRICKET_SYNC_INTERVAL_MS, {
  canExecuteSync: () => !requireLeaderElection || Boolean(cricketSyncLeaderElector?.leader),
});

/**
 * Connects to PostgreSQL before accepting traffic.
 * - production: a failed connection is fatal (exit 1) so orchestration can restart the process.
 * - development/test: logs a clear warning and continues, so the frontend and health check
 *   still work while the database is being set up.
 */
async function initDatabase(): Promise<boolean> {
  try {
    await connectDatabase();
    console.log('[Database] Connected to PostgreSQL');
    return true;
  } catch (error) {
    const reason =
      error instanceof Error ? error.message.split('\n').filter(Boolean).pop() : String(error);
    console.error(`[Database] Connection failed: ${reason}`);

    if (env.NODE_ENV === 'production') {
      process.exit(1);
    }
    console.warn('[Database] Continuing without a database connection (development mode).');
    return false;
  }
}

async function initRedis(): Promise<RedisConnectionBundle | null> {
  const redisRequired =
    env.REDIS_REQUIRED ?? env.NODE_ENV === 'production';

  if (!env.REDIS_URL) {
    if (redisRequired) {
      console.error(
        '[Redis] REDIS_URL is required in production (or when REDIS_REQUIRED=true). Exiting.'
      );
      process.exit(1);
    }
    console.warn(
      '[Redis] REDIS_URL not set; running in explicit single-instance mode (development only).'
    );
    return null;
  }

  try {
    const bundle = await connectRedisBundle(env.REDIS_URL);
    const health = await bundle.ping();
    console.log(`[Redis] Connected (ping=${health.ok ? 'PONG' : 'FAILED'}, ${health.latencyMs}ms)`);
    return bundle;
  } catch (error) {
    console.error(`[Redis] Connection failed: ${sanitizeRedisError(error)}`);
    if (redisRequired) {
      process.exit(1);
    }
    console.warn('[Redis] Continuing in single-instance mode (development only).');
    return null;
  }
}

async function bootstrap(): Promise<void> {
  dbConnected = await initDatabase();
  const redisBundle = await initRedis();
  requireLeaderElection =
    Boolean(env.REDIS_URL) || (env.REDIS_REQUIRED ?? env.NODE_ENV === 'production');

  const predictionService = new PredictionService(new PrismaPredictionRepository(prisma));
  predictionServiceRef = predictionService;
  const reconciliationScheduler = new PredictionReconciliationScheduler(predictionService, {
    intervalMs: env.PREDICTION_RECONCILE_INTERVAL_MS,
    canExecute: () => !requireLeaderElection || Boolean(reconcileLeaderElector?.leader),
    getFencingContext: () => reconcileLeaderElector?.getFencingContext() ?? null,
    requireFencing: requireLeaderElection,
  });

  let unsubscribeRedisStatus: (() => void) | null = null;
  if (redisBundle) {
    const leaseStore = new RedisLeaderLeaseStore(redisBundle.commandClient);
    leaderElector = new LeaderElector({
      store: leaseStore,
      leaseKey: env.SIMULATOR_LEASE_KEY,
      ttlMs: env.SIMULATOR_LEASE_TTL_MS,
      activateFence: async (fencing) => {
        if (!dbConnected) {
          throw new Error('Database unavailable for simulator fence activation');
        }
        await prisma.$transaction(async (tx) => {
          await assertAndAdvanceFence(tx, fencing);
        });
      },
      onAcquire: async () => {
        if (dbConnected && env.SIMULATOR_ENABLED) {
          await simulator.start();
        }
      },
      onLose: async () => {
        await simulator.stop();
      },
    });
    cricketSyncLeaderElector = new LeaderElector({
      store: leaseStore,
      leaseKey: env.CRICKET_SYNC_LEASE_KEY,
      ttlMs: env.CRICKET_SYNC_LEASE_TTL_MS,
      activateFence: async (fencing) => {
        if (!dbConnected) {
          throw new Error('Database unavailable for cricket-sync fence activation');
        }
        await prisma.$transaction(async (tx) => {
          await assertAndAdvanceFence(tx, fencing);
        });
      },
      onAcquire: () => {
        cricketScheduler.start();
      },
      onLose: async () => {
        await cricketScheduler.stop();
      },
    });
    reconcileLeaderElector = new LeaderElector({
      store: leaseStore,
      leaseKey: env.PREDICTION_RECONCILE_LEASE_KEY,
      ttlMs: env.PREDICTION_RECONCILE_LEASE_TTL_MS,
      activateFence: async (fencing) => {
        if (!dbConnected) {
          throw new Error('Database unavailable for reconciliation fence activation');
        }
        await prisma.$transaction(async (tx) => {
          await assertAndAdvanceFence(tx, fencing);
        });
      },
      onAcquire: () => {
        if (dbConnected) {
          reconciliationScheduler.start();
        }
      },
      onLose: async () => {
        await reconciliationScheduler.stop();
      },
    });

    // Immediately revoke ALL leadership leases on any Redis disconnect/error event.
    // Reconnecting ('ready') never restores leadership without a fresh lease acquisition.
    unsubscribeRedisStatus = redisBundle.onStatusChange((status) => {
      if (status === 'error' || status === 'reconnecting') {
        void leaderElector?.revokeImmediately(`redis_${status}`);
        void cricketSyncLeaderElector?.revokeImmediately(`redis_${status}`);
        void reconcileLeaderElector?.revokeImmediately(`redis_${status}`);
      }
    });
  }

  cricketDataService.setFencingProvider(
    () => cricketSyncLeaderElector?.getFencingContext() ?? null,
    requireLeaderElection
  );
  if (redisBundle) {
    cricketDataService.setSharedCache(
      new RedisCricketDataCacheStore(redisBundle.commandClient),
      {
        snapshotTtlMs: env.CRICKET_SNAPSHOT_TTL_MS,
        detailCacheTtlMs: env.CRICKET_DETAIL_CACHE_TTL_MS,
        scorecardCacheTtlMs: env.CRICKET_SCORECARD_CACHE_TTL_MS,
        commentaryCacheTtlMs: env.CRICKET_COMMENTARY_CACHE_TTL_MS,
      }
    );
    const hydrated = await cricketDataService.hydrateSnapshotFromCache();
    if (hydrated) {
      console.log('[CricketData] Hydrated live-match snapshot from shared Redis cache.');
    }
  }
  cricketDataService.setDatabasePersistence(dbConnected);
  enrichmentCacheStore.setDbEnabled(dbConnected);

  let jwtSecret = env.JWT_SECRET;
  if (!jwtSecret) {
    if (env.NODE_ENV === 'production') {
      console.error('[Security] JWT_SECRET is required in production. Exiting.');
      process.exit(1);
    }
    // Generate an ephemeral CSPRNG secret for local dev only (never a hardcoded literal).
    jwtSecret = randomBytes(32).toString('hex');
    console.warn(
      '[Security] JWT_SECRET is not set; using an ephemeral random secret (development only). Sessions will reset on restart.'
    );
  }
  // Production always uses PostgreSQL/Prisma repositories (never silent in-memory fallback).
  const authService = new AuthService(new PrismaUserRepository(prisma), jwtSecret);
  const chatRateLimiter = redisBundle
    ? new RedisChatRateLimiter(redisBundle.commandClient, {
        failClosed: env.NODE_ENV === 'production' || env.REDIS_REQUIRED === true,
      })
    : new InMemoryChatRateLimiter();
  const chatPreModerationLimiter = redisBundle
    ? new RedisSlidingWindowRateLimiter(redisBundle.commandClient, {
        keyPrefix: 'krikbuzz:ratelimit:chat-mod',
        maxRequests: env.CHAT_PREMOD_RATE_MAX,
        windowMs: env.CHAT_PREMOD_RATE_WINDOW_MS,
        failClosed: env.NODE_ENV === 'production' || env.REDIS_REQUIRED === true,
      })
    : new InMemorySlidingWindowRateLimiter(
        env.CHAT_PREMOD_RATE_MAX,
        env.CHAT_PREMOD_RATE_WINDOW_MS
      );
  const askRateLimiter = redisBundle
    ? new RedisSlidingWindowRateLimiter(redisBundle.commandClient, {
        keyPrefix: 'krikbuzz:ratelimit:ask',
        maxRequests: env.AI_ASK_RATE_MAX,
        windowMs: env.AI_ASK_RATE_WINDOW_MS,
        failClosed: env.NODE_ENV === 'production' || env.REDIS_REQUIRED === true,
      })
    : new InMemorySlidingWindowRateLimiter(env.AI_ASK_RATE_MAX, env.AI_ASK_RATE_WINDOW_MS);
  const askCache = redisBundle
    ? new AskMatchCacheService({
        store: new RedisAskMatchCacheStore(redisBundle.commandClient),
        liveStateTtlSeconds: 90,
        stableTtlSeconds: 1800,
      })
    : undefined;
  const enrichmentRefreshRateLimiter = redisBundle
    ? new RedisSlidingWindowRateLimiter(redisBundle.commandClient, {
        keyPrefix: 'krikbuzz:ratelimit:enrichment-refresh',
        maxRequests: env.ENRICHMENT_REFRESH_RATE_MAX,
        windowMs: env.ENRICHMENT_REFRESH_RATE_WINDOW_MS,
        failClosed: env.NODE_ENV === 'production' || env.REDIS_REQUIRED === true,
      })
    : new InMemorySlidingWindowRateLimiter(
        env.ENRICHMENT_REFRESH_RATE_MAX,
        env.ENRICHMENT_REFRESH_RATE_WINDOW_MS
      );

  const chatService = new ChatService({
    repository: new PrismaChatRepository(prisma),
    rateLimiter: chatRateLimiter,
    preModerationLimiter: chatPreModerationLimiter,
    groq: groqClient,
  });

const app = createApp({
    cricketDataService,
    matchAssistantService,
    askCache,
    commentaryEngine,
    resolveAskDatabaseFacts: dbConnected
      ? async (matchId: string) => {
          const dbMatch = await prisma.match.findUnique({
            where: { id: matchId },
            select: {
              id: true,
              title: true,
              status: true,
              statusText: true,
              tournament: true,
              format: true,
              venue: true,
              currentInnings: true,
              source: true,
              externalId: true,
              innings: {
                orderBy: { inningsNumber: 'asc' },
                select: {
                  inningsNumber: true,
                  battingTeam: true,
                  totalRuns: true,
                  wickets: true,
                  legalBalls: true,
                },
              },
            },
          });
          if (!dbMatch) return null;

          // For synced PROVIDER matches, prefer live SportScore details + scorecard.
          if (dbMatch.source === 'PROVIDER' && dbMatch.externalId) {
            try {
              const liveMatch = await cricketDataService.getMatchDetails(dbMatch.externalId);
              const liveScorecard = await cricketDataService
                .getScorecard(dbMatch.externalId)
                .catch(() => null);
              return buildVerifiedMatchFacts(liveMatch, liveScorecard);
            } catch {
              // Fall back to persisted PostgreSQL snapshot if provider detail lookup fails.
            }
          }

          return buildVerifiedMatchFactsFromDb(dbMatch);
        }
      : undefined,
    playerResearchService,
    playerEnrichmentAdminToken: env.PLAYER_ENRICHMENT_ADMIN_TOKEN,
    askRateLimiter,
    enrichmentRefreshRateLimiter,
    trustProxy: env.TRUST_PROXY,
    readinessCheck: async () => {
      let database: 'ok' | 'unavailable' = 'unavailable';
      try {
        await prisma.$queryRaw`SELECT 1`;
        database = 'ok';
      } catch {
        database = 'unavailable';
      }

      const redisRequired = Boolean(env.REDIS_URL) || (env.REDIS_REQUIRED ?? env.NODE_ENV === 'production');
      let redis: 'ok' | 'unavailable' | 'disabled' = 'disabled';
      if (redisBundle) {
        const ping = await redisBundle.ping();
        redis = ping.ok ? 'ok' : 'unavailable';
      } else if (redisRequired) {
        redis = 'unavailable';
      }

      const ready = database === 'ok' && (redis === 'ok' || (!redisRequired && redis === 'disabled'));
      return { ready, checks: { database, redis } };
    },
    authService,
    jwtSecret,
    predictionService,
    chatService,
    onSimulateBall: async (matchId: string) => {
      let fencing = undefined;
      if (requireLeaderElection) {
        fencing = leaderElector?.getFencingContext() ?? undefined;
        if (!fencing) {
          throw new AppError(
            'Manual simulation requires active simulator leadership (fencing enforced)',
            409
          );
        }
      }
      const result = await recordBallForMatch(matchId, generateDeliveryOutcome, {
        maxLegalBalls: env.MATCH_MAX_LEGAL_BALLS,
        fencing,
        cycleOnComplete: matchId === env.SIMULATOR_MATCH_ID,
      });
      if (result) {
        socketHub?.broadcastDemoBall(matchId, result);
        if (result.isEndOfOver || result.isInningsCompleted) {
          await settleCompletedOverFromPersistedBalls(
            predictionService,
            matchId,
            result.ball.inningsNumber,
            result.ball.overNumber,
            { allowPartialInningsEnd: result.isInningsCompleted }
          );
        }
      }
      return result;
    },
    onChatApproved: (msg) => {
      socketHub?.broadcastChatMessage(msg.matchId, msg);
    },
  });
  const server = http.createServer(app);
  socketHub = new SocketHub(server, env.CLIENT_URL, {
    redisPubClient: redisBundle?.pubClient,
    redisSubClient: redisBundle?.subClient,
    replayBalls: dbConnected
      ? async (matchId: string, since: number, limit: number) => {
          const balls = await getBallsSince(matchId, since, limit);
          return balls.map((ball) => ({
            seq: ball.seq,
            type: 'ball' as const,
            matchSource: 'DEMO_SIMULATOR' as const,
            matchId,
            timestamp: new Date().toISOString(),
            payload: { ball },
          }));
        }
      : undefined,
  });

  server.listen(env.PORT, '0.0.0.0', () => {
    console.log(
      `[Krikbuzz Live Server] running in ${env.NODE_ENV} mode on http://0.0.0.0:${env.PORT}`
    );

    if (!cricketProvider.isConfigured()) {
      console.warn(
        '[CricketData] CRICKET_API_TOKEN is not set. Real live matches are disabled; demo fallback is active.'
      );
    }

    // Run centralized sync scheduler via leader election whenever Redis is configured/required.
    if (cricketSyncLeaderElector) {
      void cricketSyncLeaderElector.start();
    } else if (!requireLeaderElection) {
      cricketScheduler.start();
    } else {
      console.warn(
        '[CricketData] Redis leadership unavailable; scheduled provider sync will stay paused (fail-closed).'
      );
    }

    // Run durable prediction settlement reconciliation once PostgreSQL & Redis are ready.
    if (reconcileLeaderElector) {
      void reconcileLeaderElector.start();
    } else if (!requireLeaderElection && dbConnected) {
      reconciliationScheduler.start();
    }

    if (!dbConnected) {
      console.warn('[Simulator] Database unavailable; demo simulator will stay paused.');
    } else if (env.SIMULATOR_ENABLED) {
      if (leaderElector) {
        void leaderElector.start();
      } else if (!requireLeaderElection) {
        void simulator.start();
      } else {
        console.warn(
          '[LeaderElection] Redis leadership unavailable; demo simulator will stay paused (fail-closed).'
        );
      }
    }
  });

  const shutdown = createGracefulShutdown({
    timeoutMs: env.SHUTDOWN_TIMEOUT_MS,
    steps: [
      {
        name: 'http-server-stop-accepting',
        run: () =>
          new Promise<void>((resolve) => {
            server.close(() => resolve());
          }),
      },
      {
        name: 'redis-status-unsubscribe',
        run: () => {
          unsubscribeRedisStatus?.();
          unsubscribeRedisStatus = null;
        },
      },
      {
        name: 'leader-electors',
        run: async () => {
          await Promise.allSettled([
            cricketSyncLeaderElector ? cricketSyncLeaderElector.stop() : Promise.resolve(),
            leaderElector ? leaderElector.stop() : Promise.resolve(),
            reconcileLeaderElector ? reconcileLeaderElector.stop() : Promise.resolve(),
          ]);
        },
      },
      {
        name: 'schedulers-and-simulator',
        run: async () => {
          await Promise.allSettled([
            cricketScheduler.stop(),
            simulator.stop(),
            reconciliationScheduler.stop(),
            commentaryEngine.stop(),
          ]);
        },
      },
      {
        name: 'socket-io',
        run: async () => {
          if (socketHub) await socketHub.close();
        },
      },
      {
        name: 'redis',
        run: async () => {
          if (redisBundle) await redisBundle.close();
        },
      },
      {
        name: 'postgres',
        run: async () => {
          await disconnectDatabase();
        },
      },
    ],
  });

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void bootstrap();
