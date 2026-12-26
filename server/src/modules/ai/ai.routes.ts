import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler';
import {
  createRateLimitMiddleware,
  InMemorySlidingWindowRateLimiter,
  type DistributedRateLimiter,
} from '../../utils/rateLimiter';
import type { CricketDataService } from '../cricket-data/cricketData.service';
import { buildVerifiedMatchFacts, type MatchAssistantService } from './matchAssistant.service';

const matchIdParamSchema = z.object({
  id: z.string().trim().min(1, 'Match ID is required'),
});

const askBodySchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, 'Question must be at least 3 characters')
    .max(300, 'Question cannot exceed 300 characters'),
});

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 15;

export function createAskTheMatchRouter(
  cricketDataService: CricketDataService,
  assistant: MatchAssistantService,
  limiter?: DistributedRateLimiter
): Router {
  const router = Router({ mergeParams: true });
  const rateLimiter = createRateLimitMiddleware(
    limiter ?? new InMemorySlidingWindowRateLimiter(RATE_LIMIT_MAX_REQUESTS, RATE_LIMIT_WINDOW_MS),
    { errorMessage: 'Too many questions. Please wait a minute and try again.' }
  );

  /**
   * POST /api/cricket/matches/:id/ask
   */
  router.post('/', rateLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paramParsed = matchIdParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        throw new AppError('Invalid match ID parameter', 400);
      }

      const bodyParsed = askBodySchema.safeParse(req.body);
      if (!bodyParsed.success) {
        const details = bodyParsed.error.issues.map((i) => i.message).join('; ');
        throw new AppError(`Invalid request body: ${details}`, 400);
      }

      const matchId = paramParsed.data.id;
      const match = await cricketDataService.getMatchDetails(matchId);
      const scorecard = await cricketDataService.getScorecard(matchId).catch(() => null);
      const facts = buildVerifiedMatchFacts(match, scorecard);
      const result = await assistant.answerQuestion(bodyParsed.data.question, facts);

      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
