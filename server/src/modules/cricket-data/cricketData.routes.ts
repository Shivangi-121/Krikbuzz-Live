import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler';
import type { CricketDataService } from './cricketData.service';

const matchIdParamSchema = z.object({
  id: z.string().trim().min(1, 'Match ID is required'),
});

/**
 * Factory creating the `/api/cricket` router bound to a CricketDataService instance.
 */
export function createCricketDataRouter(service: CricketDataService): Router {
  const router = Router();

  // GET /api/cricket/status
  router.get('/status', (_req: Request, res: Response) => {
    res.status(200).json(service.getStatus());
  });

  // GET /api/cricket/live-matches
  router.get('/live-matches', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const response = await service.getSharedLiveMatchesResponse();
      res.status(200).json(response);
    } catch (error) {
      next(error);
    }
  });

  // GET /api/cricket/matches/:id
  router.get('/matches/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = matchIdParamSchema.safeParse(req.params);
      if (!parsed.success) {
        throw new AppError('Invalid match ID parameter', 400);
      }
      const match = await service.getMatchDetails(parsed.data.id);
      res.status(200).json({ match });
    } catch (error) {
      next(error);
    }
  });

  // GET /api/cricket/matches/:id/scorecard
  router.get(
    '/matches/:id/scorecard',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = matchIdParamSchema.safeParse(req.params);
        if (!parsed.success) {
          throw new AppError('Invalid match ID parameter', 400);
        }
        const scorecard = await service.getScorecard(parsed.data.id);
        res.status(200).json({ scorecard });
      } catch (error) {
        next(error);
      }
    }
  );

  // GET /api/cricket/matches/:id/commentary
  router.get(
    '/matches/:id/commentary',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = matchIdParamSchema.safeParse(req.params);
        if (!parsed.success) {
          throw new AppError('Invalid match ID parameter', 400);
        }
        const commentary = await service.getCommentary(parsed.data.id);
        res.status(200).json({ commentary });
      } catch (error) {
        next(error);
      }
    }
  );

  return router;
}
