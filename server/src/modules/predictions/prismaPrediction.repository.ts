import type { PrismaClient } from '@prisma/client';
import { PredictionBucket } from '@prisma/client';
import { AppError } from '../../middleware/errorHandler';
import { assertAndAdvanceFence, type FencingContext } from '../../utils/fencing';
import { mapPrismaError } from '../../utils/prismaErrors';
import {
  scorePredictionBucket,
  type LeaderboardEntryDTO,
  type MatchProgress,
  type PredictionBucketLabel,
  type PredictionRecord,
  type PredictionRepository,
} from './prediction.service';

const LABEL_TO_PRISMA_BUCKET: Record<PredictionBucketLabel, PredictionBucket> = {
  '0-5': PredictionBucket.RUNS_0_5,
  '6-10': PredictionBucket.RUNS_6_10,
  '11+': PredictionBucket.RUNS_11_PLUS,
};

const PRISMA_BUCKET_TO_LABEL: Record<PredictionBucket, PredictionBucketLabel> = {
  [PredictionBucket.RUNS_0_5]: '0-5',
  [PredictionBucket.RUNS_6_10]: '6-10',
  [PredictionBucket.RUNS_11_PLUS]: '11+',
};

/**
 * Production PostgreSQL-backed prediction & leaderboard repository using Prisma ORM.
 *
 * Concurrency & integrity guarantees:
 * - One prediction per (userId, matchId, inningsNumber, overNumber) enforced by DB unique index.
 * - Over locking evaluated inside the same transaction as the insert using persisted match/innings state.
 * - Points, actualRuns, and settledAt persisted atomically in a transaction.
 */
export class PrismaPredictionRepository implements PredictionRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  public async getMatchProgress(matchId: string): Promise<MatchProgress | null> {
    try {
      const match = await this.prisma.match.findUnique({
        where: { id: matchId },
        include: {
          innings: {
            select: { inningsNumber: true, legalBalls: true },
          },
        },
      });
      if (!match) return null;

      const current = match.innings.find((i) => i.inningsNumber === match.currentInnings);
      const legalBalls = current?.legalBalls ?? 0;

      // If no balls have been bowled yet and match is UPCOMING, over 0 is still open.
      if (match.status === 'UPCOMING' && legalBalls === 0) {
        return { innings: match.currentInnings, over: -1 };
      }

      return {
        innings: match.currentInnings,
        over: Math.floor(legalBalls / 6),
      };
    } catch (error) {
      throw mapPrismaError(error) ?? error;
    }
  }

  public async create(input: {
    userId: string;
    userName: string;
    matchId: string;
    inningsNumber: number;
    overNumber: number;
    bucket: PredictionBucketLabel;
    lockCheckProgress?: MatchProgress | null;
  }): Promise<PredictionRecord> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const match = await tx.match.findUnique({
          where: { id: input.matchId },
          include: {
            innings: {
              select: { inningsNumber: true, legalBalls: true },
            },
          },
        });

        if (!match) {
          throw new AppError(`Match "${input.matchId}" not found`, 404);
        }

        const currentInnings = match.innings.find(
          (i) => i.inningsNumber === match.currentInnings
        );
        const legalBalls = currentInnings?.legalBalls ?? 0;
        const dbProgress: MatchProgress =
          match.status === 'UPCOMING' && legalBalls === 0
            ? { innings: match.currentInnings, over: -1 }
            : { innings: match.currentInnings, over: Math.floor(legalBalls / 6) };

        const progress = input.lockCheckProgress ?? dbProgress;

        if (
          input.inningsNumber < progress.innings ||
          (input.inningsNumber === progress.innings && input.overNumber <= progress.over)
        ) {
          throw new AppError(
            `Predictions for innings ${input.inningsNumber}, over ${input.overNumber} are locked`,
            409
          );
        }

        const created = await tx.prediction.create({
          data: {
            userId: input.userId,
            matchId: input.matchId,
            inningsNumber: input.inningsNumber,
            overNumber: input.overNumber,
            bucket: LABEL_TO_PRISMA_BUCKET[input.bucket],
            points: 0,
          },
          include: {
            user: { select: { name: true } },
          },
        });

        return {
          id: created.id,
          userId: created.userId,
          userName: created.user.name,
          matchId: created.matchId,
          inningsNumber: created.inningsNumber,
          overNumber: created.overNumber,
          bucket: PRISMA_BUCKET_TO_LABEL[created.bucket],
          points: created.points,
          actualRuns: created.actualRuns,
          settledAt: created.settledAt,
          createdAt: created.createdAt,
        };
      });
    } catch (error) {
      throw (
        mapPrismaError(error, {
          duplicateMessage: 'Duplicate prediction: you already predicted this over',
          notFoundMessage: 'Referenced user or match not found',
        }) ?? error
      );
    }
  }

  public async settleOver(
    matchId: string,
    inningsNumber: number,
    overNumber: number,
    actualRuns: number,
    options?: { fencing?: FencingContext }
  ): Promise<number> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (options?.fencing) {
          await assertAndAdvanceFence(tx, options.fencing);
        }

        const predictions = await tx.prediction.findMany({
          where: { matchId, inningsNumber, overNumber, settledAt: null },
          select: { id: true, bucket: true },
        });

        if (predictions.length === 0) return 0;

        const now = new Date();
        let settledCount = 0;
        for (const prediction of predictions) {
          // Conditional atomic update guarantees exactly-once settlement under concurrency.
          const updated = await tx.prediction.updateMany({
            where: { id: prediction.id, settledAt: null },
            data: {
              points: scorePredictionBucket(
                PRISMA_BUCKET_TO_LABEL[prediction.bucket],
                actualRuns
              ),
              actualRuns,
              settledAt: now,
            },
          });
          settledCount += updated.count;
        }

        return settledCount;
      });
    } catch (error) {
      throw mapPrismaError(error) ?? error;
    }
  }

  public async getLeaderboard(matchId: string): Promise<LeaderboardEntryDTO[]> {
    try {
      const grouped = await this.prisma.prediction.groupBy({
        by: ['userId'],
        where: { matchId },
        _sum: { points: true },
        _count: { _all: true },
      });

      if (grouped.length === 0) return [];

      const userIds = grouped.map((g) => g.userId);
      const users = await this.prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, name: true },
      });
      const nameById = new Map(users.map((u) => [u.id, u.name]));

      return grouped
        .map((row) => ({
          userId: row.userId,
          name: nameById.get(row.userId) ?? 'Fan',
          totalPoints: row._sum.points ?? 0,
          predictionsCount: row._count._all,
        }))
        .sort((a, b) => b.totalPoints - a.totalPoints || a.name.localeCompare(b.name))
        .map((entry, idx) => ({
          rank: idx + 1,
          ...entry,
        }));
    } catch (error) {
      throw mapPrismaError(error) ?? error;
    }
  }
}
