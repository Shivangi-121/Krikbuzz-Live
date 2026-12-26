import { MatchStatus } from '@prisma/client';
import { prisma } from '../config/database';
import {
  recordBallForMatch,
  type PersistedBallResult,
} from '../modules/balls/ball.service';
import { formatOvers } from '../modules/balls/scoring.engine';
import { StaleLeaderError, type FencingContext } from '../utils/fencing';
import { generateDeliveryOutcome } from './outcomeGenerator';

export interface BallSimulatorConfig {
  matchId: string;
  intervalMs: number;
  maxLegalBalls: number;
  /**
   * Optional hook invoked AFTER a ball transaction commits.
   * Left unused in Milestone 3; Milestone 4 will plug WebSocket broadcasting here.
   */
  onBallPersisted?: (event: PersistedBallResult) => void;
  /**
   * Optional leadership guard evaluated right before persisting each tick.
   * Returning false stops the simulator immediately (fail-closed).
   */
  canExecuteTick?: () => boolean;
  /**
   * Returns the current leader fencing context when distributed leadership is active.
   * Passed into `recordBallForMatch` for transactional PostgreSQL validation.
   */
  getFencingContext?: () => FencingContext | null;
  /** When true, refuses to perform an unfenced write if no fencing context is available. */
  requireFencing?: boolean;
  /**
   * When true, automatically transitions into a new match cycle after an even innings completes
   * and keeps the match live indefinitely (used for the always-live `demo` match).
   */
  cycleOnComplete?: boolean;
  /** Optional idempotent hook invoked before starting to ensure the target match exists. */
  ensureMatchExists?: () => Promise<void>;
}

/**
 * Automated persistent cricket ball simulator.
 *
 * - Guarded by `isRunning` so duplicate loops cannot start accidentally.
 * - Uses recursive `setTimeout` instead of `setInterval` so slow DB transactions
 *   never cause overlapping ticks.
 * - Awaits the current in-flight transaction on `stop()` for clean shutdown.
 */
export class BallSimulator {
  private readonly config: BallSimulatorConfig;
  private isRunning = false;
  private timer: NodeJS.Timeout | null = null;
  private inFlightPromise: Promise<void> | null = null;

  constructor(config: BallSimulatorConfig) {
    this.config = config;
  }

  public get running(): boolean {
    return this.isRunning;
  }

  public async start(): Promise<void> {
    if (this.isRunning) {
      console.warn(
        `[Simulator] Already running for match "${this.config.matchId}". Ignoring duplicate start.`
      );
      return;
    }

    if (this.config.ensureMatchExists) {
      try {
        await this.config.ensureMatchExists();
      } catch (error) {
        const reason =
          error instanceof Error ? error.message.split('\n').filter(Boolean).pop() : String(error);
        console.error(`[Simulator] Failed to ensure match "${this.config.matchId}" exists: ${reason}`);
        return;
      }
    }

    let match: { id: string; status: MatchStatus } | null = null;
    try {
      match = await prisma.match.findUnique({
        where: { id: this.config.matchId },
        select: { id: true, status: true },
      });
    } catch (error) {
      const reason =
        error instanceof Error ? error.message.split('\n').filter(Boolean).pop() : String(error);
      console.error(`[Simulator] Could not verify match "${this.config.matchId}": ${reason}`);
      return;
    }

    if (!match) {
      console.warn(
        `[Simulator] Match "${this.config.matchId}" not found. Simulator will not start.`
      );
      return;
    }

    if (match.status === MatchStatus.COMPLETED && !this.config.cycleOnComplete) {
      console.log(
        `[Simulator] Match "${this.config.matchId}" is already COMPLETED. Simulator will not start.`
      );
      return;
    }

    this.isRunning = true;
    console.log(
      `[Simulator] Started for match "${this.config.matchId}" (interval: ${this.config.intervalMs}ms, maxLegalBalls: ${this.config.maxLegalBalls}, cycleOnComplete: ${Boolean(this.config.cycleOnComplete)})`
    );
    this.scheduleNextTick(0);
  }

  public async stop(): Promise<void> {
    if (!this.isRunning && this.timer === null && this.inFlightPromise === null) {
      return;
    }

    this.isRunning = false;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    if (this.inFlightPromise !== null) {
      await this.inFlightPromise;
    }

    console.log(`[Simulator] Stopped for match "${this.config.matchId}".`);
  }

  private scheduleNextTick(delayMs: number): void {
    if (!this.isRunning) {
      return;
    }

    this.timer = setTimeout(() => {
      this.timer = null;
      this.inFlightPromise = this.runSingleTick().finally(() => {
        this.inFlightPromise = null;
        if (this.isRunning) {
          this.scheduleNextTick(this.config.intervalMs);
        }
      });
    }, delayMs);
  }

  private async runSingleTick(): Promise<void> {
    if (this.config.canExecuteTick && !this.config.canExecuteTick()) {
      console.warn(
        `[Simulator] Leadership guard denied tick for match "${this.config.matchId}". Stopping loop.`
      );
      this.isRunning = false;
      return;
    }

    const fencing = this.config.getFencingContext?.() ?? null;
    if (this.config.requireFencing && !fencing) {
      console.warn(
        `[Simulator] Fencing context unavailable for match "${this.config.matchId}". Refusing unfenced write.`
      );
      this.isRunning = false;
      return;
    }

    try {
      const result = await recordBallForMatch(this.config.matchId, generateDeliveryOutcome, {
        maxLegalBalls: this.config.maxLegalBalls,
        fencing: fencing ?? undefined,
        cycleOnComplete: this.config.cycleOnComplete,
      });

      if (result === null) {
        console.log(
          `[Simulator] Match "${this.config.matchId}" has finished or is unavailable. Stopping loop.`
        );
        this.isRunning = false;
        return;
      }

      const { ball, innings, matchStatus } = result;
      console.log(
        `[Simulator] seq=${ball.seq} | Inn ${ball.inningsNumber} (${innings.battingTeam}) ${innings.totalRuns}/${innings.wickets} (${formatOvers(
          innings.legalBalls
        )} ov) | +${ball.totalRuns}${ball.extraType ? ` ${ball.extraType}` : ''}${
          ball.isWicket ? ` W(${ball.wicketType})` : ''
        } | status=${matchStatus}`
      );

      this.config.onBallPersisted?.(result);

      if (matchStatus === MatchStatus.COMPLETED && !this.config.cycleOnComplete) {
        console.log(`[Simulator] Match "${this.config.matchId}" COMPLETED. Stopping loop.`);
        this.isRunning = false;
      }
    } catch (error) {
      if (error instanceof StaleLeaderError) {
        console.warn(`[Simulator] ${error.message}. Stopping loop immediately.`);
        this.isRunning = false;
        return;
      }
      const reason =
        error instanceof Error ? error.message.split('\n').filter(Boolean).pop() : String(error);
      console.error(`[Simulator] Failed to persist ball: ${reason}`);
    }
  }
}
