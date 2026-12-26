import cors from 'cors';
import express, { Application, Request, Response } from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { createAskTheMatchRouter } from './modules/ai/ai.routes';
import type { MatchAssistantService } from './modules/ai/matchAssistant.service';
import { createRequireAuth, requireAdmin } from './modules/auth/auth.middleware';
import { createAuthRouter } from './modules/auth/auth.routes';
import type { AuthService } from './modules/auth/auth.service';
import { createChatRouter } from './modules/chat/chat.routes';
import type { ChatService } from './modules/chat/chat.service';
import { createCricketDataRouter } from './modules/cricket-data/cricketData.routes';
import type { CricketDataService } from './modules/cricket-data/cricketData.service';
import { matchRouter } from './modules/matches/match.routes';
import { createPlayerEnrichmentRouter } from './modules/player-enrichment/playerEnrichment.routes';
import type { PlayerResearchService } from './modules/player-enrichment/playerResearch.service';
import {
  createLeaderboardRouter,
  createPredictionRouter,
} from './modules/predictions/prediction.routes';
import type { PredictionService } from './modules/predictions/prediction.service';

export interface CreateAppOptions {
  cricketDataService?: CricketDataService;
  matchAssistantService?: MatchAssistantService;
  playerResearchService?: PlayerResearchService;
  playerEnrichmentAdminToken?: string;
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

  // Security headers
  app.use(helmet());

  // Cross-origin resource sharing for the frontend client
  app.use(
    cors({
      origin: env.CLIENT_URL,
      credentials: true,
    })
  );

  // Parse incoming JSON payloads
  app.use(express.json());

  // Mandatory health-check endpoint
  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok' });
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
      createAskTheMatchRouter(options.cricketDataService, options.matchAssistantService)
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
        createAskTheMatchRouter(options.cricketDataService, options.matchAssistantService)
      );
    }

    if (options.playerResearchService) {
      app.use(
        '/api/cricket/matches/:id/player-enrichment',
        createPlayerEnrichmentRouter({
          cricketDataService: options.cricketDataService,
          playerResearchService: options.playerResearchService,
          adminToken: options.playerEnrichmentAdminToken,
        })
      );
    }
  }

  // Unmatched routes & centralized error handling
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
