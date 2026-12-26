import { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';

/**
 * Custom application error carrying an HTTP status code.
 */
export class AppError extends Error {
  public readonly statusCode: number;
  public readonly isOperational: boolean;

  constructor(message: string, statusCode = 500, isOperational = true) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = isOperational;
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

export interface ErrorResponseBody {
  status: 'error';
  message: string;
  stack?: string;
}

/**
 * Builds the safe HTTP error payload for the given environment.
 * - Operational AppErrors preserve their explicit status code and message.
 * - Unexpected internal errors in production always return generic "Internal server error"
 *   without stack traces or internal diagnostic details.
 */
export function buildErrorResponse(
  err: Error | AppError,
  nodeEnv: string = env.NODE_ENV
): { statusCode: number; body: ErrorResponseBody } {
  const isOperationalAppError = err instanceof AppError && err.isOperational;
  const statusCode = err instanceof AppError ? err.statusCode : 500;
  const isProduction = nodeEnv === 'production';

  const message = isOperationalAppError
    ? err.message || 'Request failed'
    : isProduction
      ? 'Internal server error'
      : err.message || 'Internal server error';

  return {
    statusCode,
    body: {
      status: 'error',
      message,
      ...(nodeEnv === 'development' && { stack: err.stack }),
    },
  };
}

/**
 * Fallback handler for unmatched routes.
 */
export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
}

/**
 * Centralized Express error-handling middleware.
 */
export function errorHandler(
  err: Error | AppError,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  const { statusCode, body } = buildErrorResponse(err);

  if (env.NODE_ENV !== 'test') {
    // Log error name/message server-side without dumping request headers or credentials.
    console.error(`[Error ${statusCode}] ${err.name}: ${err.message}`);
  }

  res.status(statusCode).json(body);
}
