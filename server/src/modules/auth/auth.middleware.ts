import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../../middleware/errorHandler';
import { verifyJwt, type AuthTokenPayload } from '../../utils/jwt';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthTokenPayload;
    }
  }
}

export function createRequireAuth(jwtSecret: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const header = req.header('authorization');
    if (!header || !header.toLowerCase().startsWith('bearer ')) {
      next(new AppError('Authentication required: missing Bearer token', 401));
      return;
    }

    const token = header.slice(7).trim();
    try {
      req.user = verifyJwt(token, jwtSecret);
      next();
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Invalid token';
      next(new AppError(`Authentication failed: ${msg}`, 401));
    }
  };
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    next(new AppError('Authentication required', 401));
    return;
  }
  if (req.user.role !== 'ADMIN') {
    next(new AppError('Forbidden: admin role required', 403));
    return;
  }
  next();
}
