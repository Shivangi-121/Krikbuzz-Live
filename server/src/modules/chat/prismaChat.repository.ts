import { ModerationStatus, type PrismaClient } from '@prisma/client';
import { mapPrismaError } from '../../utils/prismaErrors';
import type { ChatMessageDTO, ChatRepository } from './chat.service';

/**
 * Production PostgreSQL-backed fan chat repository using Prisma ORM.
 *
 * Only APPROVED messages are persisted; rejected messages are never stored.
 */
export class PrismaChatRepository implements ChatRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  public async create(input: {
    matchId: string;
    userId: string;
    userName: string;
    text: string;
    moderationSource: 'ai' | 'rule_fallback';
  }): Promise<ChatMessageDTO> {
    try {
      const created = await this.prisma.chatMessage.create({
        data: {
          matchId: input.matchId,
          userId: input.userId,
          text: input.text,
          moderationStatus: ModerationStatus.APPROVED,
          moderationSource: input.moderationSource,
        },
        include: {
          user: { select: { name: true } },
        },
      });

      return {
        id: created.id,
        matchId: created.matchId,
        userId: created.userId,
        userName: created.user.name,
        text: created.text,
        moderationStatus: 'APPROVED',
        moderationSource:
          created.moderationSource === 'ai' ? 'ai' : 'rule_fallback',
        createdAt: created.createdAt.toISOString(),
      };
    } catch (error) {
      throw (
        mapPrismaError(error, {
          notFoundMessage: 'Referenced user or match not found',
        }) ?? error
      );
    }
  }

  public async listByMatch(matchId: string, limit = 200): Promise<ChatMessageDTO[]> {
    try {
      const rows = await this.prisma.chatMessage.findMany({
        where: {
          matchId,
          moderationStatus: ModerationStatus.APPROVED,
        },
        include: {
          user: { select: { name: true } },
        },
        // Fetch newest N deterministically, then reverse for chronological display.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
      });

      return rows.reverse().map((row) => ({
        id: row.id,
        matchId: row.matchId,
        userId: row.userId,
        userName: row.user.name,
        text: row.text,
        moderationStatus: 'APPROVED',
        moderationSource: row.moderationSource === 'ai' ? 'ai' : 'rule_fallback',
        createdAt: row.createdAt.toISOString(),
      }));
    } catch (error) {
      throw mapPrismaError(error) ?? error;
    }
  }
}
