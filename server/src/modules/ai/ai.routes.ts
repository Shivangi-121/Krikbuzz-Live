import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler';
import {
  createRateLimitMiddleware,
  InMemorySlidingWindowRateLimiter,
  type DistributedRateLimiter,
} from '../../utils/rateLimiter';
import type { CricketDataService } from '../cricket-data/cricketData.service';
import type { VerifiedMatchFacts } from './ai.types';
import type { AskMatchCacheService } from './askMatchCache.service';
import { GroqApiError } from './groq.client';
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

export type ResolveDatabaseFactsFn = (matchId: string) => Promise<VerifiedMatchFacts | null>;

export function createAskTheMatchRouter(
  cricketDataService: CricketDataService,
  assistant: MatchAssistantService,
  limiter?: DistributedRateLimiter,
  resolveDatabaseFacts?: ResolveDatabaseFactsFn,
  askCache?: AskMatchCacheService
): Router {
  const router = Router({ mergeParams: true });
  const rateLimiter = createRateLimitMiddleware(
    limiter ?? new InMemorySlidingWindowRateLimiter(RATE_LIMIT_MAX_REQUESTS, RATE_LIMIT_WINDOW_MS),
    { errorMessage: 'Too many questions. Please wait a minute and try again.' }
  );

  /**
   * POST /api/matches/:id/ask
   * POST /api/cricket/matches/:id/ask
   *
   * Resolves verified match facts from either:
   *  1. The live cricket provider (by externalId slug), or
   *  2. PostgreSQL persisted match records (by DB match id, including `demo`,
   *     and delegating PROVIDER matches with `externalId` back to live data).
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
      let facts: VerifiedMatchFacts | null = null;

      // 1. Try persisted PostgreSQL match resolution first when supplied
      //    (so `demo` and DB cuids returned by GET /api/matches never hit SportScore unnecessarily).
      if (resolveDatabaseFacts) {
        facts = await resolveDatabaseFacts(matchId);
      }

      // 2. Fallback to external cricket data provider by externalId slug.
      if (!facts) {
        const match = await cricketDataService.getMatchDetails(matchId);
        const scorecard = await cricketDataService.getScorecard(matchId).catch(() => null);
        facts = buildVerifiedMatchFacts(match, scorecard);
      }

      if (askCache) {
        const cached = await askCache.getOrCompute(bodyParsed.data.question, facts, () =>
          assistant.answerQuestion(bodyParsed.data.question, facts)
        );
        res.setHeader('X-Ask-Cache', cached.cacheStatus);
        res.status(200).json(cached.response);
        return;
      }

      const result = await assistant.answerQuestion(bodyParsed.data.question, facts);
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof GroqApiError) {
        if (error.statusCode === 429 && error.retryAfter) {
          res.setHeader('Retry-After', error.retryAfter);
        }
        next(new AppError(error.message, error.statusCode));
        return;
      }
      next(error);
    }
  });

  return router;
}
