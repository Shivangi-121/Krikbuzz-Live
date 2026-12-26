import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler';
import { getBallsSince } from './ball.service';

const matchIdParamSchema = z.object({
  id: z.string().trim().min(1, 'Match ID is required'),
});

const ballsQuerySchema = z.object({
  since: z.coerce
    .number()
    .int('since must be an integer')
    .min(0, 'since must be 0 or greater')
    .default(0),
  limit: z.coerce
    .number()
    .int('limit must be an integer')
    .min(1, 'limit must be at least 1')
    .max(500, 'limit cannot exceed 500')
    .default(100),
});

export const ballRouter = Router({ mergeParams: true });

/**
 * GET /api/matches/:id/balls?since=0&limit=100
 * Returns balls with sequence number strictly greater than `since` in ascending order.
 */
ballRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const paramResult = matchIdParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      throw new AppError('Invalid match ID parameter', 400);
    }

    const queryResult = ballsQuerySchema.safeParse(req.query);
    if (!queryResult.success) {
      const details = queryResult.error.issues.map((issue) => issue.message).join('; ');
      throw new AppError(`Invalid query parameters: ${details}`, 400);
    }

    const { id } = paramResult.data;
    const { since, limit } = queryResult.data;
    const balls = await getBallsSince(id, since, limit);

    res.status(200).json({ balls });
  } catch (error) {
    next(error);
  }
});
