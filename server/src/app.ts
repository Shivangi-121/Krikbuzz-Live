import cors from 'cors';
import express, { Application, Request, Response } from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { matchRouter } from './modules/matches/match.routes';

/**
 * Creates and configures the Express application instance.
 * Kept separate from server startup so it can be tested or reused cleanly.
 */
export function createApp(): Application {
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

  // Unmatched routes & centralized error handling
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
