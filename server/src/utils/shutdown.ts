export interface ShutdownStep {
  name: string;
  run: () => Promise<void> | void;
}

export interface GracefulShutdownOptions {
  timeoutMs: number;
  steps: ShutdownStep[];
  onExit?: (code: number) => void;
}

/**
 * Coordinates idempotent graceful shutdown with a forced exit deadline.
 * - Repeated signals (SIGINT/SIGTERM) never duplicate cleanup.
 * - Unrefs the deadline timer so it cannot keep the process alive.
 */
export function createGracefulShutdown(options: GracefulShutdownOptions) {
  let activePromise: Promise<void> | null = null;
  const onExit = options.onExit ?? ((code: number) => process.exit(code));

  return (signal: string): Promise<void> => {
    if (activePromise) {
      return activePromise;
    }

    console.log(`\nReceived ${signal}. Shutting down gracefully (deadline: ${options.timeoutMs}ms)...`);

    let exited = false;
    const finish = (code: number): void => {
      if (exited) return;
      exited = true;
      clearTimeout(deadlineTimer);
      onExit(code);
    };

    const deadlineTimer = setTimeout(() => {
      console.error(`[Shutdown] Forced exit after ${options.timeoutMs}ms deadline.`);
      finish(1);
    }, options.timeoutMs);
    deadlineTimer.unref();

    activePromise = (async () => {
      for (const step of options.steps) {
        try {
          await step.run();
        } catch (error) {
          console.error(
            `[Shutdown] Step "${step.name}" error:`,
            error instanceof Error ? error.message : String(error)
          );
        }
      }
      finish(0);
    })();

    return activePromise;
  };
}
