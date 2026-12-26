import { prisma } from '../../config/database';
import type {
  CaptainDesignationType,
  EnrichedTeamCaptain,
  EnrichmentVerificationStatus,
  GroundingCitation,
} from './playerEnrichment.types';

export interface StoredTeamEnrichment {
  matchId: string;
  teamId: string;
  teamName: string;
  data: EnrichedTeamCaptain;
  provider: string;
  model: string | null;
  researchedAt: Date;
  expiresAt: Date;
}

export interface EnrichmentCacheStore {
  get(matchId: string, teamId: string): Promise<StoredTeamEnrichment | null>;
  upsert(record: StoredTeamEnrichment): Promise<void>;
}

function keyOf(matchId: string, teamId: string): string {
  return `${matchId}::${teamId}`;
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * In-memory cache store used in unit tests and as a transparent fallback
 * when PostgreSQL is unavailable in development.
 */
export class InMemoryEnrichmentCacheStore implements EnrichmentCacheStore {
  private readonly map = new Map<string, StoredTeamEnrichment>();

  public async get(matchId: string, teamId: string): Promise<StoredTeamEnrichment | null> {
    return this.map.get(keyOf(matchId, teamId)) ?? null;
  }

  public async upsert(record: StoredTeamEnrichment): Promise<void> {
    this.map.set(keyOf(record.matchId, record.teamId), record);
  }
}

/**
 * Persistent PostgreSQL cache store backed by Prisma (`captain_enrichment_cache`).
 * Mirrors writes into an in-memory store so read/write resilience is preserved
 * if the database is temporarily unreachable.
 */
export class PrismaEnrichmentCacheStore implements EnrichmentCacheStore {
  private readonly memoryFallback = new InMemoryEnrichmentCacheStore();
  private dbEnabled: boolean;

  constructor(dbEnabled = true) {
    this.dbEnabled = dbEnabled;
  }

  public setDbEnabled(enabled: boolean): void {
    this.dbEnabled = enabled;
  }

  public async get(matchId: string, teamId: string): Promise<StoredTeamEnrichment | null> {
    if (this.dbEnabled) {
      try {
        const row = await prisma.captainEnrichmentCache.findUnique({
          where: { matchId_teamId: { matchId, teamId } },
        });
        if (row) {
          const record: StoredTeamEnrichment = {
            matchId: row.matchId,
            teamId: row.teamId,
            teamName: row.teamName,
            provider: row.provider,
            model: row.model,
            researchedAt: row.researchedAt,
            expiresAt: row.expiresAt,
            data: {
              teamId: row.teamId,
              teamName: row.teamName,
              verificationStatus: row.verificationStatus as EnrichmentVerificationStatus,
              confidenceReasons: safeParseJson<string[]>(row.confidenceReasonsJson, []),
              sources: safeParseJson<GroundingCitation[]>(row.sourcesJson, []),
              lastVerifiedAt: row.researchedAt.toISOString(),
              captain:
                row.captainName && row.playerId
                  ? {
                      playerId: row.playerId,
                      name: row.captainName,
                      designation: row.designation as CaptainDesignationType,
                      playingRole: row.playingRole,
                      battingStyle: row.battingStyle,
                      bowlingStyle: row.bowlingStyle,
                      profileSummary: row.profileSummary,
                      imageUrl: row.imageUrl,
                      imageSourceUrl: row.imageSourceUrl,
                    }
                  : null,
            },
          };
          await this.memoryFallback.upsert(record);
          return record;
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message.split('\n').pop() : String(error);
        console.warn(`[EnrichmentCache] DB read failed, using memory fallback: ${reason}`);
      }
    }

    return this.memoryFallback.get(matchId, teamId);
  }

  public async upsert(record: StoredTeamEnrichment): Promise<void> {
    await this.memoryFallback.upsert(record);

    if (!this.dbEnabled) return;

    try {
      const cap = record.data.captain;
      await prisma.captainEnrichmentCache.upsert({
        where: { matchId_teamId: { matchId: record.matchId, teamId: record.teamId } },
        create: {
          matchId: record.matchId,
          teamId: record.teamId,
          teamName: record.teamName,
          playerId: cap?.playerId ?? null,
          captainName: cap?.name ?? null,
          designation: cap?.designation ?? 'UNKNOWN',
          playingRole: cap?.playingRole ?? null,
          battingStyle: cap?.battingStyle ?? null,
          bowlingStyle: cap?.bowlingStyle ?? null,
          profileSummary: cap?.profileSummary ?? null,
          imageUrl: cap?.imageUrl ?? null,
          imageSourceUrl: cap?.imageSourceUrl ?? null,
          verificationStatus: record.data.verificationStatus,
          sourcesJson: JSON.stringify(record.data.sources),
          confidenceReasonsJson: JSON.stringify(record.data.confidenceReasons),
          provider: record.provider,
          model: record.model,
          researchedAt: record.researchedAt,
          expiresAt: record.expiresAt,
        },
        update: {
          teamName: record.teamName,
          playerId: cap?.playerId ?? null,
          captainName: cap?.name ?? null,
          designation: cap?.designation ?? 'UNKNOWN',
          playingRole: cap?.playingRole ?? null,
          battingStyle: cap?.battingStyle ?? null,
          bowlingStyle: cap?.bowlingStyle ?? null,
          profileSummary: cap?.profileSummary ?? null,
          imageUrl: cap?.imageUrl ?? null,
          imageSourceUrl: cap?.imageSourceUrl ?? null,
          verificationStatus: record.data.verificationStatus,
          sourcesJson: JSON.stringify(record.data.sources),
          confidenceReasonsJson: JSON.stringify(record.data.confidenceReasons),
          provider: record.provider,
          model: record.model,
          researchedAt: record.researchedAt,
          expiresAt: record.expiresAt,
        },
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message.split('\n').pop() : String(error);
      console.warn(`[EnrichmentCache] DB upsert failed, kept in memory: ${reason}`);
    }
  }
}
