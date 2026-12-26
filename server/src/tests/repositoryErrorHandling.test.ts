import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Prisma } from '@prisma/client';
import { AppError } from '../middleware/errorHandler';
import { AuthService } from '../modules/auth/auth.service';
import { PrismaUserRepository } from '../modules/auth/prismaUser.repository';
import { ChatService } from '../modules/chat/chat.service';
import { PrismaChatRepository } from '../modules/chat/prismaChat.repository';
import {
  PredictionService,
  scorePredictionBucket,
} from '../modules/predictions/prediction.service';
import { PrismaPredictionRepository } from '../modules/predictions/prismaPrediction.repository';
import { mapPrismaError } from '../utils/prismaErrors';
import { hashPassword, verifyPassword } from '../utils/password';

describe('Prisma error mapping & repository unavailable behavior', () => {
  it('maps P2002 to 409 conflict without leaking internals', () => {
    const err = new Prisma.PrismaClientKnownRequestError('Unique failed', {
      code: 'P2002',
      clientVersion: '6.5.0',
    });
    const mapped = mapPrismaError(err, { duplicateMessage: 'Duplicate email' });
    assert.ok(mapped instanceof AppError);
    assert.equal(mapped.statusCode, 409);
    assert.equal(mapped.message, 'Duplicate email');
  });

  it('maps P2003 and P2025 to 404 not found', () => {
    const fkErr = new Prisma.PrismaClientKnownRequestError('FK failed', {
      code: 'P2003',
      clientVersion: '6.5.0',
    });
    const nfErr = new Prisma.PrismaClientKnownRequestError('Not found', {
      code: 'P2025',
      clientVersion: '6.5.0',
    });
    assert.equal(mapPrismaError(fkErr)?.statusCode, 404);
    assert.equal(mapPrismaError(nfErr)?.statusCode, 404);
  });

  it('maps P1001 and PrismaClientInitializationError to 503 unavailable', () => {
    const p1001 = new Prisma.PrismaClientKnownRequestError("Can't reach db", {
      code: 'P1001',
      clientVersion: '6.5.0',
    });
    const initErr = new Prisma.PrismaClientInitializationError('Connection refused', '6.5.0');
    assert.equal(mapPrismaError(p1001)?.statusCode, 503);
    assert.equal(mapPrismaError(initErr)?.statusCode, 503);
  });

  it('Prisma repositories surface 503 when PostgreSQL is unreachable', async () => {
    const downError = new Prisma.PrismaClientInitializationError(
      'Can\'t reach database server',
      '6.5.0'
    );
    const fakePrisma = {
      user: {
        findUnique: async () => {
          throw downError;
        },
        create: async () => {
          throw downError;
        },
      },
      prediction: {
        groupBy: async () => {
          throw downError;
        },
      },
      chatMessage: {
        findMany: async () => {
          throw downError;
        },
      },
      $transaction: async () => {
        throw downError;
      },
    } as never;

    const userRepo = new PrismaUserRepository(fakePrisma);
    await assert.rejects(
      () => userRepo.findByEmail('a@b.com'),
      (err: unknown) => err instanceof AppError && err.statusCode === 503
    );

    const predRepo = new PrismaPredictionRepository(fakePrisma);
    await assert.rejects(
      () => predRepo.getLeaderboard('demo'),
      (err: unknown) => err instanceof AppError && err.statusCode === 503
    );

    const chatRepo = new PrismaChatRepository(fakePrisma);
    await assert.rejects(
      () => chatRepo.listByMatch('demo'),
      (err: unknown) => err instanceof AppError && err.statusCode === 503
    );
  });

  it('preserves scrypt password hashing and never returns passwordHash in auth responses', async () => {
    const hashed = await hashPassword('super-secret-pass');
    assert.notEqual(hashed, 'super-secret-pass');
    assert.equal(await verifyPassword('super-secret-pass', hashed), true);
    assert.equal(await verifyPassword('wrong-pass', hashed), false);

    const users = new Map<string, { id: string; name: string; email: string; passwordHash: string; role: 'USER'; createdAt: Date }>();
    const authService = new AuthService(
      {
        findByEmail: async (e) => users.get(e) ?? null,
        create: async (input) => {
          const rec = { ...input, id: 'u1', role: 'USER' as const, createdAt: new Date() };
          users.set(input.email, rec);
          return rec;
        },
      },
      'unit-test-secret-at-least-32-characters-long'
    );
    const result = await authService.signup({
      name: 'Rohit',
      email: 'Rohit@Example.com',
      password: 'password123',
    });
    assert.equal('passwordHash' in result.user, false);
    assert.equal(result.user.email, 'rohit@example.com');
  });

  it('computes exact (10), adjacent (3), and non-adjacent (0) prediction scores', () => {
    assert.equal(scorePredictionBucket('0-5', 3), 10);
    assert.equal(scorePredictionBucket('6-10', 5), 3);
    assert.equal(scorePredictionBucket('11+', 15), 10);
    assert.equal(scorePredictionBucket('0-5', 12), 0);
  });

  it('does not persist chat messages rejected by moderation', async () => {
    const saved: string[] = [];
    const chatService = new ChatService({
      repository: {
        create: async (input) => {
          saved.push(input.text);
          return {
            id: 'm1',
            matchId: input.matchId,
            userId: input.userId,
            userName: input.userName,
            text: input.text,
            moderationStatus: 'APPROVED',
            moderationSource: input.moderationSource,
            createdAt: new Date().toISOString(),
          };
        },
        listByMatch: async () => [],
      },
    });

    await assert.rejects(
      () =>
        chatService.postMessage({
          matchId: 'demo',
          userId: 'u1',
          userName: 'Fan',
          text: 'you are a fucking bastard',
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 422
    );
    assert.equal(saved.length, 0);
  });
});
