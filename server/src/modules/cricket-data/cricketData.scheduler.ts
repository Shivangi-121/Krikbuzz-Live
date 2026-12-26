import type { CricketDataService } from './cricketData.service';

export interface CricketDataSchedulerOptions {
  /**
   * Optional leadership guard evaluated right before each sync execution.
   * Returning false stops scheduled polling immediately (fail-closed).
   */
  canExecuteSync?: () => boolean;
}

/**
 * Centralized background sync scheduler for the cricket data provider.
 * Uses recursive setTimeout and an in-flight guard so slow upstream calls never overlap.
 */
export class CricketDataScheduler {
  private readonly service: CricketDataService;
  private readonly intervalMs: number;
  private readonly canExecuteSync: (() => boolean) | undefined;
  private isRunning = false;
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<void> | null = null;

  constructor(
    service: CricketDataService,
    intervalMs: number,
    options: CricketDataSchedulerOptions = {}
  ) {
    this.service = service;
    this.intervalMs = intervalMs;
    this.canExecuteSync = options.canExecuteSync;
  }

  public get running(): boolean {
    return this.isRunning;
  }

  public start(): void {
    if (this.isRunning) {
      console.warn('[CricketData] Scheduler already running. Ignoring duplicate start.');
      return;
    }
    this.isRunning = true;
    console.log(`[CricketData] Scheduler started (interval: ${this.intervalMs}ms)`);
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
    console.log('[CricketData] Scheduler stopped.');
  }

  private scheduleNext(delayMs: number): void {
    if (!this.isRunning) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.isRunning) return;

      if (this.canExecuteSync && !this.canExecuteSync()) {
        console.warn('[CricketData] Leadership guard denied sync tick. Stopping scheduler.');
        this.isRunning = false;
        return;
      }

      if (this.inFlight !== null) {
        // Never overlap an existing upstream sync request.
        this.scheduleNext(this.intervalMs);
        return;
      }

      this.inFlight = this.service.syncLiveMatches().finally(() => {
        this.inFlight = null;
        if (this.isRunning) {
          this.scheduleNext(this.intervalMs);
        }
      });
    }, delayMs);
  }
}
