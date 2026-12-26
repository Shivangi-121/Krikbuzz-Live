import http from 'http';
import { createApp } from './app';
import { env } from './config/env';

const app = createApp();
const server = http.createServer(app);

server.listen(env.PORT, () => {
  console.log(
    `[Krikbuzz Live Server] running in ${env.NODE_ENV} mode on http://localhost:${env.PORT}`
  );
});

const shutdown = (signal: string): void => {
  console.log(`\nReceived ${signal}. Shutting down gracefully...`);
  server.close(() => {
    console.log('HTTP server closed.');
    process.exit(0);
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
