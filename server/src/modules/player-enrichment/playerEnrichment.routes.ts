import { createHash, timingSafeEqual } from 'crypto';
import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler';
import type { CricketDataService } from '../cricket-data/cricketData.service';
import type { PlayerResearchService } from './playerResearch.service';

/**
 * Constant-time token comparison using fixed-length SHA-256 digests.
 * Safe for unequal token lengths and does not leak expected token length.
 */
export function safeTokenEquals(provided: string, expected: string): boolean {
  const providedDigest = createHash('sha256').update(provided, 'utf8').digest();
  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

const matchIdParamSchema = z.object({
  id: z.string().trim().min(1, 'Match ID is required'),
});

const REFRESH_WINDOW_MS = 60_000;
const REFRESH_MAX_REQUESTS = 5;

function createRefreshRateLimiter() {
  const buckets = new Map<string, number[]>();

  return (req: Request, _res: Response, next: NextFunction): void => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const recent = (buckets.get(key) ?? []).filter((ts) => now - ts < REFRESH_WINDOW_MS);
    if (recent.length >= REFRESH_MAX_REQUESTS) {
      next(new AppError('Too many enrichment refresh requests. Try again shortly.', 429));
      return;
    }
    recent.push(now);
    buckets.set(key, recent);
    next();
  };
}

export interface PlayerEnrichmentRouterOptions {
  cricketDataService: CricketDataService;
  playerResearchService: PlayerResearchService;
  adminToken: string | undefined;
}

export function createPlayerEnrichmentRouter(options: PlayerEnrichmentRouterOptions): Router {
  const router = Router({ mergeParams: true });
  const rateLimitRefresh = createRefreshRateLimiter();

  const requireAdmin = (req: Request, _res: Response, next: NextFunction): void => {
    const expectedToken = options.adminToken?.trim();
    if (!expectedToken) {
      next(new AppError('Admin refresh token is not configured on the server', 503));
      return;
    }
    const headerToken = (
      req.header('x-admin-token') ??
      req.header('authorization')?.replace(/^Bearer\s+/i, '')
    )?.trim();

    if (!headerToken || !safeTokenEquals(headerToken, expectedToken)) {
      next(new AppError('Unauthorized: valid admin token required to refresh enrichment', 401));
      return;
    }
    next();
  };

  /**
   * GET /api/cricket/matches/:id/player-enrichment
   * Returns cached enrichment if fresh; otherwise runs web-grounded Gemini research once.
   */
  router.get('/', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = matchIdParamSchema.safeParse(req.params);
      if (!parsed.success) {
        throw new AppError('Invalid match ID parameter', 400);
      }

      const match = await options.cricketDataService.getMatchDetails(parsed.data.id);
      const enrichment = await options.playerResearchService.enrichTeamCaptains(match);
      res.status(200).json(enrichment);
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /api/cricket/matches/:id/player-enrichment/refresh
   * Admin-only, rate-limited forced refresh bypassing the cache.
   */
  router.post(
    '/refresh',
    requireAdmin,
    rateLimitRefresh,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = matchIdParamSchema.safeParse(req.params);
        if (!parsed.success) {
          throw new AppError('Invalid match ID parameter', 400);
        }

        const match = await options.cricketDataService.getMatchDetails(parsed.data.id);
        const enrichment = await options.playerResearchService.enrichTeamCaptains(match, {
          forceRefresh: true,
        });
        res.status(200).json(enrichment);
      } catch (error) {
        next(error);
      }
    }
  );

  return router;
}
