import { PrismaClient } from '@prisma/client';
import { env } from './env';

/**
 * Single shared PrismaClient instance.
 *
 * In development, `tsx watch` re-evaluates modules on every change; caching the
 * client on globalThis prevents leaking a new connection pool on each reload.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma: PrismaClient =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

/**
 * Opens the connection pool and runs a trivial query to prove the database is reachable.
 * Throws if the database cannot be reached.
 */
export async function connectDatabase(): Promise<void> {
  await prisma.$connect();
  await prisma.$queryRaw`SELECT 1`;
}

/**
 * Closes all pooled connections. Safe to call even if the connection was never established.
 */
export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
}
