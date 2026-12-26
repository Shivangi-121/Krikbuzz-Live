import { randomUUID } from 'crypto';
import { AppError } from '../../middleware/errorHandler';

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

export interface PredictionRecord {
  id: string;
  userId: string;
  userName: string;
  matchId: string;
  inningsNumber: number;
  overNumber: number;
  bucket: PredictionBucketLabel;
  points: number;
  createdAt: Date;
}

export interface LeaderboardEntryDTO {
  rank: number;
  userId: string;
  name: string;
  totalPoints: number;
  predictionsCount: number;
}

/**
 * Pure prediction & leaderboard service enforcing:
 * - One prediction per (userId, matchId, inningsNumber, overNumber)
 * - Lock when the over has already begun (`overNumber <= currentOverIndex`)
 * - 10 pts exact, 3 pts adjacent
 */
export class PredictionService {
  private readonly records = new Map<string, PredictionRecord>();
  private readonly matchCurrentOver = new Map<string, { innings: number; over: number }>();

  private keyFor(
    userId: string,
    matchId: string,
    inningsNumber: number,
    overNumber: number
  ): string {
    return `${userId}::${matchId}::${inningsNumber}::${overNumber}`;
  }

  public setMatchProgress(matchId: string, inningsNumber: number, currentOverNumber: number): void {
    this.matchCurrentOver.set(matchId, { innings: inningsNumber, over: currentOverNumber });
  }

  public submitPrediction(input: {
    userId: string;
    userName: string;
    matchId: string;
    inningsNumber: number;
    overNumber: number;
    bucket: PredictionBucketLabel;
  }): PredictionRecord {
    const progress = this.matchCurrentOver.get(input.matchId);
    if (progress) {
      if (
        input.inningsNumber < progress.innings ||
        (input.inningsNumber === progress.innings && input.overNumber <= progress.over)
      ) {
        throw new AppError(
          `Predictions for innings ${input.inningsNumber}, over ${input.overNumber} are locked`,
          409
        );
      }
    }

    const key = this.keyFor(input.userId, input.matchId, input.inningsNumber, input.overNumber);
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
      createdAt: new Date(),
    };

    this.records.set(key, record);
    return record;
  }

  public settleOver(
    matchId: string,
    inningsNumber: number,
    overNumber: number,
    actualRuns: number
  ): number {
    let settled = 0;
    for (const record of this.records.values()) {
      if (
        record.matchId === matchId &&
        record.inningsNumber === inningsNumber &&
        record.overNumber === overNumber
      ) {
        record.points = scorePredictionBucket(record.bucket, actualRuns);
        settled++;
      }
    }
    return settled;
  }

  public getLeaderboard(matchId: string): LeaderboardEntryDTO[] {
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
