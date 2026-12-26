import { NextFunction, Request, Response, Router } from 'express';
import { ballRouter } from '../balls/ball.routes';
import { listMatches } from './match.service';

export const matchRouter = Router();

/**
 * GET /api/matches
 * Lists available matches with current innings score, wickets, and overs.
 */
matchRouter.get('/', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const matches = await listMatches();
    res.status(200).json({ matches });
  } catch (error) {
    next(error);
  }
});

// Mount nested ball events route: GET /api/matches/:id/balls?since=0
matchRouter.use('/:id/balls', ballRouter);
