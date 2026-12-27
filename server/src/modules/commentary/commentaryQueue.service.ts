export interface QueuedCommentaryJob {
  eventKey: string;
  matchId: string;
  run: () => Promise<void>;
}

export interface CommentaryQueueConfig {
  maxConcurrency: number;
  maxQueueSize: number;
  maxPerMatch: number;
}

export interface CommentaryQueueStats {
  depth: number;
  active: number;
  completedKeysCount: number;
  droppedCount: number;
}

/**
 * Bounded async commentary queue with:
 * - Configurable max concurrency
 * - Configurable max queue depth (oldest/excess dropped safely)
 * - Per-match generation cap (cost control)
 * - Duplicate job prevention (in-flight + completed key tracking)
 * - Graceful stop() that clears pending jobs and awaits in-flight work
 */
export class CommentaryQueueService {
  private readonly maxConcurrency: number;
  private readonly maxQueueSize: number;
  private readonly maxPerMatch: number;

  private readonly pending: QueuedCommentaryJob[] = [];
  private readonly queuedOrActiveKeys = new Set<string>();
  private readonly completedKeys = new Set<string>();
  private readonly perMatchCount = new Map<string, number>();

  private activeCount = 0;
  private droppedCount = 0;
  private stopped = false;
  private idleWaiters: Array<() => void> = [];

  constructor(config: CommentaryQueueConfig) {
    this.maxConcurrency = Math.max(1, config.maxConcurrency);
    this.maxQueueSize = Math.max(1, config.maxQueueSize);
    this.maxPerMatch = Math.max(1, config.maxPerMatch);
  }

  public getStats(): CommentaryQueueStats {
    return {
      depth: this.pending.length,
      active: this.activeCount,
      completedKeysCount: this.completedKeys.size,
      droppedCount: this.droppedCount,
    };
  }

  public getMatchCount(matchId: string): number {
    return this.perMatchCount.get(matchId) ?? 0;
  }

  public hasSeen(eventKey: string): boolean {
    return this.queuedOrActiveKeys.has(eventKey) || this.completedKeys.has(eventKey);
  }

  public markCompleted(eventKey: string): void {
    this.completedKeys.add(eventKey);
    if (this.completedKeys.size > 5000) {
      const oldest = this.completedKeys.values().next().value;
      if (oldest) this.completedKeys.delete(oldest);
    }
  }

  /**
   * Attempts to enqueue a job. Returns false if stopped, duplicate, over per-match cap,
   * or queue is full. Never throws or blocks the caller.
   */
  public enqueue(job: QueuedCommentaryJob): boolean {
    if (this.stopped) return false;
    if (this.hasSeen(job.eventKey)) return false;

    const currentForMatch = this.perMatchCount.get(job.matchId) ?? 0;
    if (currentForMatch >= this.maxPerMatch) {
      this.droppedCount += 1;
      return false;
    }

    if (this.pending.length >= this.maxQueueSize) {
      this.droppedCount += 1;
      return false;
    }

    this.queuedOrActiveKeys.add(job.eventKey);
    this.perMatchCount.set(job.matchId, currentForMatch + 1);
    this.pending.push(job);
    this.pump();
    return true;
  }

  public async stop(): Promise<void> {
    this.stopped = true;
    for (const job of this.pending) {
      this.queuedOrActiveKeys.delete(job.eventKey);
    }
    this.pending.length = 0;

    if (this.activeCount === 0) return;
    await new Promise<void>((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }

  public resume(): void {
    this.stopped = false;
  }

  private pump(): void {
    while (!this.stopped && this.activeCount < this.maxConcurrency && this.pending.length > 0) {
      const job = this.pending.shift()!;
      this.activeCount += 1;

      void job
        .run()
        .finally(() => {
          this.activeCount -= 1;
          this.queuedOrActiveKeys.delete(job.eventKey);
          if (this.activeCount === 0 && this.idleWaiters.length > 0) {
            const waiters = [...this.idleWaiters];
            this.idleWaiters.length = 0;
            waiters.forEach((resolve) => resolve());
          }
          this.pump();
        });
    }
  }
}
