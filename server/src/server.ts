import http from 'http';
import { createApp } from './app';
import { connectDatabase, disconnectDatabase, prisma } from './config/database';
import { env } from './config/env';
import { CommentaryGeneratorService } from './modules/ai/commentaryGenerator.service';
import { GroqClient } from './modules/ai/groq.client';
import { MatchAssistantService } from './modules/ai/matchAssistant.service';
import { AuthService } from './modules/auth/auth.service';
import { PrismaUserRepository } from './modules/auth/prismaUser.repository';
import { recordBallForMatch } from './modules/balls/ball.service';
import { ChatService } from './modules/chat/chat.service';
import { PrismaChatRepository } from './modules/chat/prismaChat.repository';
import { CaptainEnrichmentService } from './modules/cricket-data/captainEnrichment.service';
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
import { BallSimulator } from './simulator/ballSimulator';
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

const aiCommentaryGenerator = new CommentaryGeneratorService(groqClient);
const matchAssistantService = new MatchAssistantService(groqClient);

let socketHub: SocketHub | null = null;

const simulator = new BallSimulator({
  matchId: env.SIMULATOR_MATCH_ID,
  intervalMs: env.SIMULATOR_INTERVAL_MS,
  maxLegalBalls: env.MATCH_MAX_LEGAL_BALLS,
  onBallPersisted: (result) => {
    socketHub?.broadcastDemoBall(env.SIMULATOR_MATCH_ID, result);
    // Asynchronous AI commentary generation — never blocks score persistence.
    aiCommentaryGenerator.enqueue({
      eventKey: `${env.SIMULATOR_MATCH_ID}:${result.ball.seq}`,
      battingTeam: result.innings.battingTeam,
      bowlingTeam: result.innings.bowlingTeam,
      inningsNumber: result.ball.inningsNumber,
      overNumber: result.ball.overNumber,
      ballInOver: result.ball.ballInOver,
      batsmanRuns: result.ball.batsmanRuns,
      extraRuns: result.ball.extraRuns,
      extraType: result.ball.extraType,
      isWicket: result.ball.isWicket,
      wicketType: result.ball.wicketType,
    });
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
  demoHooks: {
    pause: async () => {
      await simulator.stop();
    },
    resume: async () => {
      if (dbConnected && env.SIMULATOR_ENABLED) {
        await simulator.start();
      }
    },
  },
});

const cricketScheduler = new CricketDataScheduler(cricketDataService, env.CRICKET_SYNC_INTERVAL_MS);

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

async function bootstrap(): Promise<void> {
  dbConnected = await initDatabase();
  cricketDataService.setDatabasePersistence(dbConnected);
  enrichmentCacheStore.setDbEnabled(dbConnected);

  const jwtSecret = env.JWT_SECRET ?? 'dev-only-jwt-secret-change-in-production-min32';
  // Production always uses PostgreSQL/Prisma repositories (never silent in-memory fallback).
  const authService = new AuthService(new PrismaUserRepository(prisma), jwtSecret);
  const predictionService = new PredictionService(new PrismaPredictionRepository(prisma));
  const chatService = new ChatService({
    repository: new PrismaChatRepository(prisma),
    groq: groqClient,
  });

const app = createApp({
    cricketDataService,
    matchAssistantService,
    playerResearchService,
    playerEnrichmentAdminToken: env.PLAYER_ENRICHMENT_ADMIN_TOKEN,
    authService,
    jwtSecret,
    predictionService,
    chatService,
    onSimulateBall: async (matchId: string) => {
      const result = await recordBallForMatch(matchId, generateDeliveryOutcome, {
        maxLegalBalls: env.MATCH_MAX_LEGAL_BALLS,
      });
      if (result) {
        socketHub?.broadcastDemoBall(matchId, result);
      }
      return result;
    },
    onChatApproved: (msg) => {
      socketHub?.broadcastChatMessage(msg.matchId, msg);
    },
  });
  const server = http.createServer(app);
  socketHub = new SocketHub(server, env.CLIENT_URL);

  server.listen(env.PORT, () => {
    console.log(
      `[Krikbuzz Live Server] running in ${env.NODE_ENV} mode on http://localhost:${env.PORT}`
    );

    if (!cricketProvider.isConfigured()) {
      console.warn(
        '[CricketData] CRICKET_API_TOKEN is not set. Real live matches are disabled; demo fallback is active.'
      );
    }

    // Always run the centralized sync scheduler (it manages real-vs-demo fallback internally).
    cricketScheduler.start();

    if (!dbConnected) {
      console.warn('[Simulator] Database unavailable; demo simulator will stay paused.');
    }
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\nReceived ${signal}. Shutting down gracefully...`);

    Promise.allSettled([
      cricketScheduler.stop(),
      simulator.stop(),
      socketHub ? socketHub.close() : Promise.resolve(),
    ]).finally(() => {
      server.close(() => {
        console.log('HTTP server closed.');
        disconnectDatabase()
          .then(() => console.log('[Database] Disconnected.'))
          .catch((error: unknown) => console.error('[Database] Error during disconnect:', error))
          .finally(() => process.exit(0));
      });
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

void bootstrap();
