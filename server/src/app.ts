import cors from 'cors';
import express, { Application, Request, Response } from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { createAskTheMatchRouter } from './modules/ai/ai.routes';
import type { MatchAssistantService } from './modules/ai/matchAssistant.service';
import { createCricketDataRouter } from './modules/cricket-data/cricketData.routes';
import type { CricketDataService } from './modules/cricket-data/cricketData.service';
import { matchRouter } from './modules/matches/match.routes';
import { createPlayerEnrichmentRouter } from './modules/player-enrichment/playerEnrichment.routes';
import type { PlayerResearchService } from './modules/player-enrichment/playerResearch.service';

export interface CreateAppOptions {
  cricketDataService?: CricketDataService;
  matchAssistantService?: MatchAssistantService;
  playerResearchService?: PlayerResearchService;
  playerEnrichmentAdminToken?: string;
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
