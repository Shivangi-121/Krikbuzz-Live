import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler';
import type { PredictionService } from './prediction.service';

const predictionBodySchema = z
  .object({
    inningsNumber: z.number().int().min(1).optional(),
    innings: z.number().int().min(1).optional(),
    overNumber: z.number().int().min(0).optional(),
    over: z.number().int().min(0).optional(),
    bucket: z.enum(['0-5', '6-10', '11+']),
  })
  .transform((data, ctx) => {
    const inningsNumber = data.inningsNumber ?? data.innings;
    const overNumber = data.overNumber ?? data.over;
    if (inningsNumber === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['innings'],
        message: 'innings (or inningsNumber) is required',
      });
      return z.NEVER;
    }
    if (overNumber === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['over'],
        message: 'over (or overNumber) is required',
      });
      return z.NEVER;
    }
    return { inningsNumber, overNumber, bucket: data.bucket };
  });

export function createPredictionRouter(
  predictionService: PredictionService,
  requireAuth: (req: Request, res: Response, next: NextFunction) => void
): Router {
  const router = Router({ mergeParams: true });

  // POST /api/matches/:id/predictions
  router.post('/', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const matchId = String(req.params.id ?? '').trim();
      if (!matchId) throw new AppError('Match ID is required', 400);

      const parsed = predictionBodySchema.safeParse(req.body);
      if (!parsed.success) {
        const msg = parsed.error.issues.map((i) => i.message).join('; ');
        throw new AppError(`Invalid prediction payload: ${msg}`, 400);
      }

      const record = await predictionService.submitPrediction({
        userId: req.user!.sub,
        userName: req.user!.name,
        matchId,
        inningsNumber: parsed.data.inningsNumber,
        overNumber: parsed.data.overNumber,
        bucket: parsed.data.bucket,
      });

      res.status(201).json({ prediction: record });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export function createLeaderboardRouter(predictionService: PredictionService): Router {
  const router = Router({ mergeParams: true });

  // GET /api/matches/:id/leaderboard
  router.get('/', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const matchId = String(req.params.id ?? '').trim();
      if (!matchId) throw new AppError('Match ID is required', 400);

      const leaderboard = await predictionService.getLeaderboard(matchId);
      res.status(200).json({ matchId, leaderboard });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
