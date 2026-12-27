import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler';
import type { CommentaryEngineService } from './commentaryEngine.service';

const matchIdParamSchema = z.object({
  id: z.string().trim().min(1, 'Match ID is required'),
});

export function createCommentaryStatusRouter(engine: CommentaryEngineService): Router {
  const router = Router();

  // GET /api/commentary/status
  router.get('/status', (_req: Request, res: Response) => {
    res.status(200).json(engine.getStatus());
  });

  return router;
}

export function createMatchAICommentaryRouter(engine: CommentaryEngineService): Router {
  const router = Router({ mergeParams: true });

  // GET /api/matches/:id/commentary/ai
  router.get('/', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = matchIdParamSchema.safeParse(req.params);
      if (!parsed.success) {
        throw new AppError('Invalid match ID parameter', 400);
      }

      const matchId = parsed.data.id;
      const events = await engine.listMatchCommentary(matchId, 100);
      res.status(200).json({
        matchId,
        provider: 'gemini',
        available: events.length > 0,
        message:
          events.length > 0
            ? null
            : 'No AI-generated commentary is available yet for this match. Verified delivery events are required before generating commentary.',
        events,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
