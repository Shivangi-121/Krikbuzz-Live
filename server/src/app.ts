import cors from 'cors';
import express, { Application, Request, Response } from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { createAskTheMatchRouter, type ResolveDatabaseFactsFn } from './modules/ai/ai.routes';
import type { AskMatchCacheService } from './modules/ai/askMatchCache.service';
import type { MatchAssistantService } from './modules/ai/matchAssistant.service';
import { createRequireAuth, requireAdmin } from './modules/auth/auth.middleware';
import { createAuthRouter } from './modules/auth/auth.routes';
import type { AuthService } from './modules/auth/auth.service';
import { createChatRouter } from './modules/chat/chat.routes';
import type { ChatService } from './modules/chat/chat.service';
import {
  createCommentaryStatusRouter,
  createMatchAICommentaryRouter,
} from './modules/commentary/commentary.routes';
import type { CommentaryEngineService } from './modules/commentary/commentaryEngine.service';
import { createCricketDataRouter } from './modules/cricket-data/cricketData.routes';
import type { CricketDataService } from './modules/cricket-data/cricketData.service';
import { matchRouter } from './modules/matches/match.routes';
import { createPlayerEnrichmentRouter } from './modules/player-enrichment/playerEnrichment.routes';
import type { PlayerResearchService } from './modules/player-enrichment/playerResearch.service';
import type { DistributedRateLimiter } from './utils/rateLimiter';
import {
  createLeaderboardRouter,
  createPredictionRouter,
} from './modules/predictions/prediction.routes';
import type { PredictionService } from './modules/predictions/prediction.service';

export interface ReadinessReport {
  ready: boolean;
  checks: {
    database: 'ok' | 'unavailable';
    redis: 'ok' | 'unavailable' | 'disabled';
  };
}

export interface CreateAppOptions {
  cricketDataService?: CricketDataService;
  matchAssistantService?: MatchAssistantService;
  resolveAskDatabaseFacts?: ResolveDatabaseFactsFn;
  askCache?: AskMatchCacheService;
  commentaryEngine?: CommentaryEngineService;
  playerResearchService?: PlayerResearchService;
  playerEnrichmentAdminToken?: string;
  askRateLimiter?: DistributedRateLimiter;
  enrichmentRefreshRateLimiter?: DistributedRateLimiter;
  trustProxy?: boolean;
  readinessCheck?: () => Promise<ReadinessReport>;
  authService?: AuthService;
  jwtSecret?: string;
  predictionService?: PredictionService;
  chatService?: ChatService;
  onSimulateBall?: (matchId: string) => Promise<unknown>;
  onChatApproved?: (msg: {
    matchId: string;
    id: string;
    userId: string;
    userName: string;
    text: string;
    createdAt: string;
  }) => void;
}

/**
 * Creates and configures the Express application instance.
 * Kept separate from server startup so it can be tested or reused cleanly.
 */
export function createApp(options: CreateAppOptions = {}): Application {
  const app = express();

  // Only honor X-Forwarded-For when explicitly behind a trusted reverse proxy.
  app.set('trust proxy', options.trustProxy ?? env.TRUST_PROXY);

  // Security headers
  app.use(helmet());

  // Cross-origin resource sharing for the frontend client
  app.use(
    cors({
      origin: env.CLIENT_URL,
      credentials: true,
    })
  );

  // Parse incoming JSON payloads with explicit size limit
  app.use(express.json({ limit: '100kb' }));

  // Mandatory liveness endpoint (contract unchanged)
  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok' });
  });

  // Dependency readiness endpoint (checks PostgreSQL & required Redis without leaking secrets)
  app.get('/api/ready', async (_req: Request, res: Response) => {
    if (!options.readinessCheck) {
      res.status(200).json({
        status: 'ready',
        checks: { database: 'ok', redis: 'disabled' },
      });
      return;
    }

    try {
      const report = await options.readinessCheck();
      res.status(report.ready ? 200 : 503).json({
        status: report.ready ? 'ready' : 'not_ready',
        checks: report.checks,
      });
    } catch {
      res.status(503).json({
        status: 'not_ready',
        checks: { database: 'unavailable', redis: 'unavailable' },
      });
    }
  });

  const requireAuth = options.jwtSecret ? createRequireAuth(options.jwtSecret) : null;

  // M1: Authentication routes
  if (options.authService) {
    app.use('/api/auth', createAuthRouter(options.authService));
  }

  // M4: Predictions & Leaderboard
  if (options.predictionService) {
    app.use('/api/matches/:id/leaderboard', createLeaderboardRouter(options.predictionService));
    if (requireAuth) {
      app.use(
        '/api/matches/:id/predictions',
        createPredictionRouter(options.predictionService, requireAuth)
      );
    }
  }

  // M5: Moderated Fan Chat
  if (options.chatService && requireAuth) {
    app.use(
      '/api/matches/:id/chat',
      createChatRouter(options.chatService, requireAuth, options.onChatApproved)
    );
  }

  // M1: Admin-only simulation endpoint
  if (options.onSimulateBall && requireAuth) {
    app.post('/api/matches/:id/simulate', requireAuth, requireAdmin, async (req, res, next) => {
      try {
        const matchId = String(req.params.id ?? '').trim();
        const result = await options.onSimulateBall!(matchId);
        res.status(201).json({ status: 'simulated', matchId, result });
      } catch (error) {
        next(error);
      }
    });
  }

  // M6: Unified Ask the Match alias
  if (options.cricketDataService && options.matchAssistantService) {
    app.use(
      '/api/matches/:id/ask',
      createAskTheMatchRouter(
        options.cricketDataService,
        options.matchAssistantService,
        options.askRateLimiter,
        options.resolveAskDatabaseFacts,
        options.askCache
      )
    );
  }

  // Gemini AI Live Commentary routes (separated from Groq Ask the Match)
  if (options.commentaryEngine) {
    app.use('/api/commentary', createCommentaryStatusRouter(options.commentaryEngine));
    app.use(
      '/api/matches/:id/commentary/ai',
      createMatchAICommentaryRouter(options.commentaryEngine)
    );
  }

  // Match & ball routes
  app.use('/api/matches', matchRouter);

  // External real-world cricket data & fallback status routes
  if (options.cricketDataService) {
    app.use('/api/cricket', createCricketDataRouter(options.cricketDataService));

    if (options.matchAssistantService) {
      app.use(
        '/api/cricket/matches/:id/ask',
        createAskTheMatchRouter(
          options.cricketDataService,
          options.matchAssistantService,
          options.askRateLimiter,
          options.resolveAskDatabaseFacts,
          options.askCache
        )
      );
    }

    if (options.playerResearchService) {
      app.use(
        '/api/cricket/matches/:id/player-enrichment',
        createPlayerEnrichmentRouter({
          cricketDataService: options.cricketDataService,
          playerResearchService: options.playerResearchService,
          adminToken: options.playerEnrichmentAdminToken,
          refreshRateLimiter: options.enrichmentRefreshRateLimiter,
        })
      );
    }
  }

  // Unmatched routes & centralized error handling
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
