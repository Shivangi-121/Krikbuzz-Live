import assert from 'node:assert/strict';
import http from 'http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app';
import { AuthService, InMemoryUserRepository } from '../modules/auth/auth.service';
import { ChatService } from '../modules/chat/chat.service';
import {
  PredictionService,
  scorePredictionBucket,
} from '../modules/predictions/prediction.service';
import { signJwt } from '../utils/jwt';

const TEST_SECRET = 'unit-test-secret-at-least-32-characters-long';

describe('M1–M5 REST Contract Tests', () => {
  let server: http.Server;
  let baseUrl: string;
  let fanToken: string;
  let adminToken: string;
  const predictionService = new PredictionService();

  before(async () => {
    predictionService.setMatchProgress('demo', 1, 2);
    const authService = new AuthService(new InMemoryUserRepository(), TEST_SECRET);
    const chatService = new ChatService(); // rule-based fallback moderation

    const app = createApp({
      authService,
      jwtSecret: TEST_SECRET,
      predictionService,
      chatService,
      onSimulateBall: async (matchId) => ({ matchId, seq: 1 }),
    });

    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('No port');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    adminToken = signJwt(
      { sub: 'admin-1', email: 'admin@krikbuzz.dev', name: 'Admin', role: 'ADMIN' },
      TEST_SECRET
    );
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('GET /api/health returns 200 { status: "ok" }', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok' });
  });

  it('POST /api/auth/signup creates a fan user and rejects duplicate email', async () => {
    const res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Virat Fan',
        email: 'fan@example.com',
        password: 'password123',
      }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as { token: string; user: { role: string } };
    assert.ok(body.token);
    assert.equal(body.user.role, 'USER');
    fanToken = body.token;

    const dup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Dup Fan',
        email: 'fan@example.com',
        password: 'password123',
      }),
    });
    assert.equal(dup.status, 409);
  });

  it('POST /api/auth/login validates credentials', async () => {
    const bad = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'fan@example.com', password: 'wrong' }),
    });
    assert.equal(bad.status, 401);

    const ok = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'fan@example.com', password: 'password123' }),
    });
    assert.equal(ok.status, 200);
  });

  it('POST /api/matches/:id/simulate enforces auth (401) and admin role (403 -> 201)', async () => {
    const unauth = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: 'POST' });
    assert.equal(unauth.status, 401);

    const asFan = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(asFan.status, 403);

    const asAdmin = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(asAdmin.status, 201);
  });

  it('scores predictions correctly (10 exact, 3 adjacent, 0 far)', () => {
    assert.equal(scorePredictionBucket('6-10', 8), 10);
    assert.equal(scorePredictionBucket('6-10', 4), 3);
    assert.equal(scorePredictionBucket('6-10', 14), 3);
    assert.equal(scorePredictionBucket('0-5', 14), 0);
  });

  it('POST /api/matches/:id/predictions handles lock, duplicate, and leaderboard', async () => {
    // Locked over (current over is 2)
    const locked = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ inningsNumber: 1, overNumber: 2, bucket: '6-10' }),
    });
    assert.equal(locked.status, 409);

    // Valid future over
    const ok = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ inningsNumber: 1, overNumber: 3, bucket: '6-10' }),
    });
    assert.equal(ok.status, 201);

    // Duplicate same over
    const dup = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ inningsNumber: 1, overNumber: 3, bucket: '11+' }),
    });
    assert.equal(dup.status, 409);

    // Problem-statement contract alias: { innings, over, bucket }
    const aliasOk = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: 1, over: 4, bucket: '0-5' }),
    });
    assert.equal(aliasOk.status, 201);

    // Settle over 3 with 9 runs -> 10 points exact match!
    await predictionService.settleOver('demo', 1, 3, 9);
    const lb = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
    assert.equal(lb.status, 200);
    const lbBody = (await lb.json()) as { leaderboard: Array<{ totalPoints: number }> };
    assert.equal(lbBody.leaderboard[0].totalPoints, 10);
  });

  it('POST /api/matches/:id/chat blocks abusive text with 422 and enforces 5 msgs/10s limit', async () => {
    const abusive = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: 'you are a fucking bastard' }),
    });
    assert.equal(abusive.status, 422);

    // Send 5 allowed messages
    for (let i = 1; i <= 5; i++) {
      // First abusive attempt already consumed 1 slot in the sliding window — test rate limit with fresh admin user
      const r = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ text: `Great shot number ${i}!` }),
      });
      assert.equal(r.status, 201);
    }

    // 6th message within 10s must return 429
    const sixth = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ text: 'Too fast!' }),
    });
    assert.equal(sixth.status, 429);
  });
});
