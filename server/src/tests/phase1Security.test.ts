import assert from 'node:assert/strict';
import http from 'http';
import { describe, it } from 'node:test';
import express from 'express';
import { parseEnvConfig } from '../config/env';
import { AppError, buildErrorResponse } from '../middleware/errorHandler';
import {
  createPlayerEnrichmentRouter,
  safeTokenEquals,
} from '../modules/player-enrichment/playerEnrichment.routes';
import type { CricketDataService } from '../modules/cricket-data/cricketData.service';
import type { PlayerResearchService } from '../modules/player-enrichment/playerResearch.service';

const BASE_ENV: NodeJS.ProcessEnv = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/krikbuzz_live',
  CLIENT_URL: 'http://localhost:5173',
};

describe('Phase 1 Security — Production JWT validation', () => {
  it('fails in production when JWT_SECRET is missing', () => {
    const result = parseEnvConfig({
      ...BASE_ENV,
      NODE_ENV: 'production',
    });
    assert.equal(result.success, false);
    if (!result.success) {
      assert.ok(result.error.flatten().fieldErrors.JWT_SECRET?.length);
    }
  });

  it('fails in production when JWT_SECRET is too short or uses a weak placeholder', () => {
    const tooShort = parseEnvConfig({
      ...BASE_ENV,
      NODE_ENV: 'production',
      JWT_SECRET: 'short-secret',
    });
    assert.equal(tooShort.success, false);

    const placeholder = parseEnvConfig({
      ...BASE_ENV,
      NODE_ENV: 'production',
      JWT_SECRET: 'dev-only-jwt-secret-change-in-production-min32',
    });
    assert.equal(placeholder.success, false);

    const repeated = parseEnvConfig({
      ...BASE_ENV,
      NODE_ENV: 'production',
      JWT_SECRET: 'a'.repeat(40),
    });
    assert.equal(repeated.success, false);
  });

  it('succeeds in production with a strong JWT_SECRET', () => {
    const result = parseEnvConfig({
      ...BASE_ENV,
      NODE_ENV: 'production',
      JWT_SECRET: '9f8e7d6c5b4a3928172635445566778899aabbccddeeff00',
    });
    assert.equal(result.success, true);
  });

  it('allows local development without JWT_SECRET', () => {
    const result = parseEnvConfig({
      ...BASE_ENV,
      NODE_ENV: 'development',
    });
    assert.equal(result.success, true);
  });
});

describe('Phase 1 Security — Constant-time admin token comparison', () => {
  it('accepts valid tokens, rejects invalid tokens, and handles unequal lengths without throwing', () => {
    assert.equal(safeTokenEquals('super-secret-admin-token', 'super-secret-admin-token'), true);
    assert.equal(safeTokenEquals('super-secret-admin-token', 'super-secret-admin-tokeN'), false);
    assert.equal(safeTokenEquals('short', 'a-much-longer-admin-token-value'), false);
    assert.equal(safeTokenEquals('', 'non-empty-admin-token'), false);
  });

  it('returns 503 when admin token is unconfigured and 401 for invalid token', async () => {
    const makeServer = (adminToken: string | undefined) => {
      const app = express();
      app.use(
        '/api/matches/:id/enrichment',
        createPlayerEnrichmentRouter({
          cricketDataService: {
            getMatchDetails: async () => ({}),
          } as unknown as CricketDataService,
          playerResearchService: {
            enrichTeamCaptains: async () => ({ ok: true }),
          } as unknown as PlayerResearchService,
          adminToken,
        })
      );
      app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        const { statusCode, body } = buildErrorResponse(err, 'production');
        res.status(statusCode).json(body);
      });
      return http.createServer(app);
    };

    // Missing admin token config -> 503
    const s1 = makeServer(undefined);
    await new Promise<void>((r) => s1.listen(0, r));
    const p1 = (s1.address() as { port: number }).port;
    try {
      const res = await fetch(`http://127.0.0.1:${p1}/api/matches/demo/enrichment/refresh`, { method: 'POST' });
      assert.equal(res.status, 503);
    } finally {
      await new Promise<void>((r) => s1.close(() => r()));
    }

    // Configured token: wrong length -> 401, valid -> 200
    const s2 = makeServer('exact-admin-token-123456');
    await new Promise<void>((r) => s2.listen(0, r));
    const p2 = (s2.address() as { port: number }).port;
    try {
      const bad = await fetch(`http://127.0.0.1:${p2}/api/matches/demo/enrichment/refresh`, {
        method: 'POST',
        headers: { 'x-admin-token': 'x' },
      });
      assert.equal(bad.status, 401);

      const ok = await fetch(`http://127.0.0.1:${p2}/api/matches/demo/enrichment/refresh`, {
        method: 'POST',
        headers: { 'x-admin-token': 'exact-admin-token-123456' },
      });
      assert.equal(ok.status, 200);
    } finally {
      await new Promise<void>((r) => s2.close(() => r()));
    }
  });
});

describe('Phase 1 Security — Production error sanitization', () => {
  it('hides unexpected internal error details and stack traces in production', () => {
    const internalErr = new Error('postgres://admin:secret@db.internal:5432 connection crashed');
    const res = buildErrorResponse(internalErr, 'production');
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'Internal server error');
    assert.equal('stack' in res.body, false);
  });

  it('preserves operational AppError messages in production', () => {
    const appErr = new AppError('Duplicate prediction: already submitted', 409, true);
    const res = buildErrorResponse(appErr, 'production');
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.message, 'Duplicate prediction: already submitted');
  });

  it('retains useful diagnostics and stack trace in development', () => {
    const internalErr = new Error('Helpful debug detail');
    const res = buildErrorResponse(internalErr, 'development');
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'Helpful debug detail');
    assert.ok(res.body.stack);
  });
});
