import { Prisma } from '@prisma/client';
import { AppError } from '../middleware/errorHandler';

/**
 * Checks whether an unknown error is a Prisma known request error with the given code.
 */
export function isPrismaKnownError(error: unknown, code: string): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === code
  );
}

/**
 * Translates common Prisma / PostgreSQL errors into safe HTTP AppErrors
 * without leaking connection strings, credentials, or SQL internals.
 */
export function mapPrismaError(error: unknown, context: {
  duplicateMessage?: string;
  notFoundMessage?: string;
} = {}): AppError | null {
  if (error instanceof AppError) {
    return error;
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      return new AppError(
        context.duplicateMessage ?? 'A record with this unique value already exists',
        409
      );
    }
    if (error.code === 'P2003' || error.code === 'P2025') {
      return new AppError(
        context.notFoundMessage ?? 'Referenced record not found',
        404
      );
    }
    if (error.code === 'P1001' || error.code === 'P1002' || error.code === 'P1008' || error.code === 'P1017') {
      return new AppError('Database is temporarily unavailable', 503);
    }
  }

  if (
    error instanceof Prisma.PrismaClientInitializationError ||
    error instanceof Prisma.PrismaClientRustPanicError
  ) {
    return new AppError('Database is temporarily unavailable', 503);
  }

  return null;
}
