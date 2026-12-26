import http from 'http';
import { createApp } from './app';
import { connectDatabase, disconnectDatabase } from './config/database';
import { env } from './config/env';
import { BallSimulator } from './simulator/ballSimulator';

const simulator = new BallSimulator({
  matchId: env.SIMULATOR_MATCH_ID,
  intervalMs: env.SIMULATOR_INTERVAL_MS,
  maxLegalBalls: env.MATCH_MAX_LEGAL_BALLS,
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

async function bootstrap(): Promise<void> {
  const dbConnected = await initDatabase();

  const app = createApp();
  const server = http.createServer(app);

  server.listen(env.PORT, () => {
    console.log(
      `[Krikbuzz Live Server] running in ${env.NODE_ENV} mode on http://localhost:${env.PORT}`
    );

    if (dbConnected && env.SIMULATOR_ENABLED) {
      void simulator.start();
    } else if (!env.SIMULATOR_ENABLED) {
      console.log('[Simulator] Disabled via SIMULATOR_ENABLED=false.');
    } else {
      console.warn('[Simulator] Skipped startup because database is not connected.');
    }
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\nReceived ${signal}. Shutting down gracefully...`);

    simulator
      .stop()
      .catch((error: unknown) => console.error('[Simulator] Error during stop:', error))
      .finally(() => {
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
