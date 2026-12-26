import { randomUUID } from 'crypto';
import { AppError } from '../../middleware/errorHandler';
import type { FencingContext } from '../../utils/fencing';

export type PredictionBucketLabel = '0-5' | '6-10' | '11+';

const BUCKET_ORDER: readonly PredictionBucketLabel[] = ['0-5', '6-10', '11+'];

/**
 * Classifies actual runs scored in an over into the canonical prediction bucket.
 */
export function bucketForRuns(runs: number): PredictionBucketLabel {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/**
 * Scores a prediction against actual over runs:
 * - 10 points for the exact bucket
 * - 3 points for an adjacent bucket
 * - 0 points otherwise
 */
export function scorePredictionBucket(
  predicted: PredictionBucketLabel,
  actualRuns: number
): number {
  const actual = bucketForRuns(actualRuns);
  if (predicted === actual) return 10;

  const predIdx = BUCKET_ORDER.indexOf(predicted);
  const actualIdx = BUCKET_ORDER.indexOf(actual);
  if (Math.abs(predIdx - actualIdx) === 1) return 3;

  return 0;
}

export interface MatchProgress {
  innings: number;
  over: number;
}

export interface PredictionRecord {
  id: string;
  userId: string;
  userName: string;
  matchId: string;
  inningsNumber: number;
  overNumber: number;
  bucket: PredictionBucketLabel;
  points: number;
  actualRuns?: number | null;
  settledAt?: Date | null;
  createdAt: Date;
}

export interface LeaderboardEntryDTO {
  rank: number;
  userId: string;
  name: string;
  totalPoints: number;
  predictionsCount: number;
}

export interface PredictionRepository {
  create(input: {
    userId: string;
    userName: string;
    matchId: string;
    inningsNumber: number;
    overNumber: number;
    bucket: PredictionBucketLabel;
    lockCheckProgress?: MatchProgress | null;
  }): Promise<PredictionRecord>;
  settleOver(
    matchId: string,
    inningsNumber: number,
    overNumber: number,
    actualRuns: number,
    options?: { fencing?: FencingContext }
  ): Promise<number>;
  getLeaderboard(matchId: string): Promise<LeaderboardEntryDTO[]>;
  getMatchProgress?(matchId: string): Promise<MatchProgress | null>;
}

/**
 * In-memory prediction repository for unit tests.
 * Production code uses PrismaPredictionRepository backed by PostgreSQL.
 */
export class InMemoryPredictionRepository implements PredictionRepository {
  private readonly records = new Map<string, PredictionRecord>();

  private keyFor(
    userId: string,
    matchId: string,
    inningsNumber: number,
    overNumber: number
  ): string {
    return `${userId}::${matchId}::${inningsNumber}::${overNumber}`;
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
    if (input.lockCheckProgress) {
      if (
        input.inningsNumber < input.lockCheckProgress.innings ||
        (input.inningsNumber === input.lockCheckProgress.innings &&
          input.overNumber <= input.lockCheckProgress.over)
      ) {
        throw new AppError(
          `Predictions for innings ${input.inningsNumber}, over ${input.overNumber} are locked`,
          409
        );
      }
    }

    const key = this.keyFor(
      input.userId,
      input.matchId,
      input.inningsNumber,
      input.overNumber
    );
    if (this.records.has(key)) {
      throw new AppError('Duplicate prediction: you already predicted this over', 409);
    }

    const record: PredictionRecord = {
      id: randomUUID(),
      userId: input.userId,
      userName: input.userName,
      matchId: input.matchId,
      inningsNumber: input.inningsNumber,
      overNumber: input.overNumber,
      bucket: input.bucket,
      points: 0,
      actualRuns: null,
      settledAt: null,
      createdAt: new Date(),
    };

    this.records.set(key, record);
    return record;
  }

  public async settleOver(
    matchId: string,
    inningsNumber: number,
    overNumber: number,
    actualRuns: number
  ): Promise<number> {
    let settled = 0;
    const now = new Date();
    for (const record of this.records.values()) {
      if (
        record.matchId === matchId &&
        record.inningsNumber === inningsNumber &&
        record.overNumber === overNumber &&
        record.settledAt === null
      ) {
        record.points = scorePredictionBucket(record.bucket, actualRuns);
        record.actualRuns = actualRuns;
        record.settledAt = now;
        settled++;
      }
    }
    return settled;
  }

  public async getLeaderboard(matchId: string): Promise<LeaderboardEntryDTO[]> {
    const totals = new Map<
      string,
      { userId: string; name: string; totalPoints: number; predictionsCount: number }
    >();

    for (const record of this.records.values()) {
      if (record.matchId !== matchId) continue;
      const existing = totals.get(record.userId) ?? {
        userId: record.userId,
        name: record.userName,
        totalPoints: 0,
        predictionsCount: 0,
      };
      existing.totalPoints += record.points;
      existing.predictionsCount += 1;
      totals.set(record.userId, existing);
    }

    return [...totals.values()]
      .sort((a, b) => b.totalPoints - a.totalPoints || a.name.localeCompare(b.name))
      .map((entry, idx) => ({
        rank: idx + 1,
        ...entry,
      }));
  }
}

/**
 * Prediction & leaderboard service independent of storage backend.
 * Production uses PrismaPredictionRepository; unit tests may inject InMemoryPredictionRepository.
 */
export class PredictionService {
  private readonly repository: PredictionRepository;
  private readonly matchCurrentOver = new Map<string, MatchProgress>();

  constructor(repository: PredictionRepository = new InMemoryPredictionRepository()) {
    this.repository = repository;
  }

  public setMatchProgress(
    matchId: string,
    inningsNumber: number,
    currentOverNumber: number
  ): void {
    this.matchCurrentOver.set(matchId, { innings: inningsNumber, over: currentOverNumber });
  }

  public async submitPrediction(input: {
    userId: string;
    userName: string;
    matchId: string;
    inningsNumber: number;
    overNumber: number;
    bucket: PredictionBucketLabel;
  }): Promise<PredictionRecord> {
    const cachedProgress = this.matchCurrentOver.get(input.matchId) ?? null;

    if (cachedProgress) {
      if (
        input.inningsNumber < cachedProgress.innings ||
        (input.inningsNumber === cachedProgress.innings &&
          input.overNumber <= cachedProgress.over)
      ) {
        throw new AppError(
          `Predictions for innings ${input.inningsNumber}, over ${input.overNumber} are locked`,
          409
        );
      }
    }

    return this.repository.create({
      ...input,
      lockCheckProgress: cachedProgress,
    });
  }

  public async settleOver(
    matchId: string,
    inningsNumber: number,
    overNumber: number,
    actualRuns: number,
    options?: { fencing?: FencingContext }
  ): Promise<number> {
    return this.repository.settleOver(
      matchId,
      inningsNumber,
      overNumber,
      actualRuns,
      options
    );
  }

  public async getLeaderboard(matchId: string): Promise<LeaderboardEntryDTO[]> {
    return this.repository.getLeaderboard(matchId);
  }
}
