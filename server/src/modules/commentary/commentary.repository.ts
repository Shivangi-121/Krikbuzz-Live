import { prisma } from '../../config/database';
import { assertAndAdvanceFence, type FencingContext } from '../../utils/fencing';
import type { PersistedAICommentaryRecord } from './commentary.types';

export interface CommentaryRepository {
  hasCommentary(eventKey: string, matchId: string, seq?: number | null): Promise<boolean>;
  saveCommentary(
    record: PersistedAICommentaryRecord,
    options?: { fencing?: FencingContext }
  ): Promise<boolean>;
  listByMatch(matchId: string, limit?: number): Promise<PersistedAICommentaryRecord[]>;
}

/**
 * In-memory commentary repository for unit tests and non-DB mode.
 */
export class InMemoryCommentaryRepository implements CommentaryRepository {
  private readonly records = new Map<string, PersistedAICommentaryRecord>();

  public async hasCommentary(eventKey: string): Promise<boolean> {
    return this.records.has(eventKey);
  }

  public async saveCommentary(record: PersistedAICommentaryRecord): Promise<boolean> {
    if (this.records.has(record.eventKey)) {
      return false;
    }
    this.records.set(record.eventKey, record);
    return true;
  }

  public async listByMatch(matchId: string, limit = 50): Promise<PersistedAICommentaryRecord[]> {
    return [...this.records.values()]
      .filter((r) => r.matchId === matchId)
      .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.createdAt.localeCompare(b.createdAt))
      .slice(-limit);
  }
}

/**
 * PostgreSQL/Prisma repository reusing the existing `balls` table columns
 * (`aiCommentary`, `aiCommentaryAt`, `externalEventId`, `commentarySource`).
 *
 * Guarantees:
 * - Idempotent write: only updates if `aiCommentary` is still NULL.
 * - Transactional fencing validation when a `FencingContext` is provided.
 * - Never blocks or overwrites official provider commentary (`commentary`).
 */
export class PrismaBallCommentaryRepository implements CommentaryRepository {
  public async hasCommentary(
    eventKey: string,
    matchId: string,
    seq?: number | null
  ): Promise<boolean> {
    const where =
      typeof seq === 'number' && Number.isInteger(seq) && seq > 0
        ? { matchId_seq: { matchId, seq } }
        : { matchId_externalEventId: { matchId, externalEventId: eventKey } };

    const existing = await prisma.ball.findUnique({
      where,
      select: { aiCommentary: true },
    });
    return Boolean(existing?.aiCommentary);
  }

  public async saveCommentary(
    record: PersistedAICommentaryRecord,
    options?: { fencing?: FencingContext }
  ): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      if (options?.fencing) {
        await assertAndAdvanceFence(tx, options.fencing);
      }

      if (typeof record.seq === 'number' && Number.isInteger(record.seq) && record.seq > 0) {
        const updated = await tx.ball.updateMany({
          where: {
            matchId: record.matchId,
            seq: record.seq,
            aiCommentary: null,
          },
          data: {
            aiCommentary: record.text,
            aiCommentaryAt: new Date(record.createdAt),
            externalEventId: record.eventKey,
          },
        });
        return updated.count > 0;
      }

      const updated = await tx.ball.updateMany({
        where: {
          matchId: record.matchId,
          externalEventId: record.eventKey,
          aiCommentary: null,
        },
        data: {
          aiCommentary: record.text,
          aiCommentaryAt: new Date(record.createdAt),
        },
      });
      return updated.count > 0;
    });
  }

  public async listByMatch(matchId: string, limit = 50): Promise<PersistedAICommentaryRecord[]> {
    const rows = await prisma.ball.findMany({
      where: {
        matchId,
        aiCommentary: { not: null },
      },
      orderBy: { seq: 'asc' },
      take: limit,
      select: {
        matchId: true,
        seq: true,
        overNumber: true,
        ballInOver: true,
        batsmanRuns: true,
        extraType: true,
        isWicket: true,
        externalEventId: true,
        aiCommentary: true,
        aiCommentaryAt: true,
        createdAt: true,
        innings: { select: { inningsNumber: true } },
      },
    });

    return rows
      .filter((r) => Boolean(r.aiCommentary))
      .map((r) => {
        const eventType = r.isWicket
          ? 'WICKET'
          : r.extraType === null && r.batsmanRuns === 6
            ? 'SIX'
            : r.extraType === null && r.batsmanRuns === 4
              ? 'FOUR'
              : r.extraType ?? (r.batsmanRuns === 0 ? 'DOT' : 'RUNS');
        return {
          eventKey: r.externalEventId ?? `${matchId}:seq:${r.seq}`,
          matchId: r.matchId,
          inningsNumber: r.innings.inningsNumber,
          overNumber: r.overNumber,
          ballNumber: r.ballInOver,
          seq: r.seq,
          eventType,
          text: r.aiCommentary!,
          language: 'english',
          provider: 'gemini',
          model: 'gemini',
          source: 'ai_generated',
          sourceProvider: 'persisted',
          createdAt: (r.aiCommentaryAt ?? r.createdAt).toISOString(),
        };
      });
  }
}
