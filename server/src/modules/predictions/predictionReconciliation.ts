import { prisma } from '../../config/database';
import { StaleLeaderError, type FencingContext } from '../../utils/fencing';
import { settleCompletedOverFromPersistedBalls } from './overSettlement';
import type { PredictionService } from './prediction.service';

export interface ReconciliationSummary {
  scannedOvers: number;
  settledOvers: number;
  settledPredictions: number;
  skippedOvers: number;
  failedOvers: number;
}

/**
 * Scans PostgreSQL for unsettled predictions (`settledAt IS NULL`), checks durable
 * completion criteria against persisted `innings` and `balls` rows, and settles
 * completed overs idempotently.
 *
 * Durable completion criteria:
 * - Standard complete over: >= 6 persisted legal deliveries (`isLegal = true`).
 * - Completed innings partial final over: `innings.isCompleted === true` AND
 *   `overNumber === Math.floor((innings.legalBalls - 1) / 6)`.
 *
 * Incomplete overs are NEVER settled on restart.
 */
export async function reconcilePendingPredictions(
  predictionService: PredictionService,
  options: { fencing?: FencingContext; requireFencing?: boolean } = {}
): Promise<ReconciliationSummary> {
  const summary: ReconciliationSummary = {
    scannedOvers: 0,
    settledOvers: 0,
    settledPredictions: 0,
    skippedOvers: 0,
    failedOvers: 0,
  };

  if (options.requireFencing && !options.fencing) {
    console.warn('[Reconcile] Fencing context unavailable; refusing unfenced reconciliation.');
    return summary;
  }

  const pendingGroups = await prisma.prediction.findMany({
    where: { settledAt: null },
    distinct: ['matchId', 'inningsNumber', 'overNumber'],
    select: {
      matchId: true,
      inningsNumber: true,
      overNumber: true,
    },
    orderBy: [{ matchId: 'asc' }, { inningsNumber: 'asc' }, { overNumber: 'asc' }],
  });

  summary.scannedOvers = pendingGroups.length;

  for (const group of pendingGroups) {
    try {
      const innings = await prisma.innings.findUnique({
        where: {
          matchId_inningsNumber: {
            matchId: group.matchId,
            inningsNumber: group.inningsNumber,
          },
        },
        select: {
          isCompleted: true,
          legalBalls: true,
        },
      });

      const isFinalOverOfCompletedInnings = Boolean(
        innings &&
          innings.isCompleted &&
          innings.legalBalls > 0 &&
          group.overNumber === Math.floor((innings.legalBalls - 1) / 6)
      );

      const outcome = await settleCompletedOverFromPersistedBalls(
        predictionService,
        group.matchId,
        group.inningsNumber,
        group.overNumber,
        {
          allowPartialInningsEnd: isFinalOverOfCompletedInnings,
          fencing: options.fencing,
        }
      );

      if (outcome.skippedReason !== null) {
        summary.skippedOvers += 1;
      } else if (outcome.settledCount > 0) {
        summary.settledOvers += 1;
        summary.settledPredictions += outcome.settledCount;
      } else {
        summary.skippedOvers += 1;
      }
    } catch (error) {
      if (error instanceof StaleLeaderError) {
        console.warn(`[Reconcile] ${error.message}. Stopping reconciliation immediately.`);
        summary.failedOvers += 1;
        throw error;
      }
      summary.failedOvers += 1;
      console.error(
        `[Reconcile] Failed settling over (${group.matchId}/${group.inningsNumber}/${group.overNumber}):`,
        error instanceof Error ? error.message : String(error)
      );
    }
  }

  if (summary.scannedOvers > 0) {
    console.log(
      `[Reconcile] scanned=${summary.scannedOvers} settledOvers=${summary.settledOvers} settledPredictions=${summary.settledPredictions} skipped=${summary.skippedOvers} failed=${summary.failedOvers}`
    );
  }

  return summary;
}

export interface ReconciliationSchedulerOptions {
  intervalMs: number;
  canExecute?: () => boolean;
  getFencingContext?: () => FencingContext | null;
  requireFencing?: boolean;
}

/**
 * Non-overlapping periodic scheduler for durable prediction settlement reconciliation.
 */
export class PredictionReconciliationScheduler {
  private readonly predictionService: PredictionService;
  private readonly intervalMs: number;
  private readonly canExecute: (() => boolean) | undefined;
  private readonly getFencingContext: (() => FencingContext | null) | undefined;
  private readonly requireFencing: boolean;

  private isRunning = false;
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<void> | null = null;

  constructor(
    predictionService: PredictionService,
    options: ReconciliationSchedulerOptions
  ) {
    this.predictionService = predictionService;
    this.intervalMs = options.intervalMs;
    this.canExecute = options.canExecute;
    this.getFencingContext = options.getFencingContext;
    this.requireFencing = options.requireFencing ?? false;
  }

  public get running(): boolean {
    return this.isRunning;
  }

  public start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.scheduleNext(0);
  }

  public async stop(): Promise<void> {
    if (!this.isRunning && this.timer === null && this.inFlight === null) {
      return;
    }
    this.isRunning = false;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.inFlight !== null) {
      await this.inFlight;
    }
  }

  private scheduleNext(delayMs: number): void {
    if (!this.isRunning) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.isRunning) return;

      if (this.canExecute && !this.canExecute()) {
        this.isRunning = false;
        return;
      }

      if (this.inFlight !== null) {
        this.scheduleNext(this.intervalMs);
        return;
      }

      const fencing = this.getFencingContext?.() ?? undefined;
      this.inFlight = reconcilePendingPredictions(this.predictionService, {
        fencing,
        requireFencing: this.requireFencing,
      })
        .catch(() => {
          // StaleLeaderError / DB errors already logged; fail closed on next tick.
        })
        .then(() => undefined)
        .finally(() => {
          this.inFlight = null;
          if (this.isRunning) {
            this.scheduleNext(this.intervalMs);
          }
        });
    }, delayMs);
  }
}
