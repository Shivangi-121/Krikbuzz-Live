/**
 * Error thrown by a research provider when HTTP 429 / quota exhaustion occurs.
 * Carries an optional `retryAfterMs` parsed from headers or error text.
 */
export class RateLimitExceededError extends Error {
  public readonly statusCode = 429;
  public readonly retryAfterMs: number | null;

  constructor(message: string, retryAfterMs: number | null = null) {
    super(message);
    this.name = 'RateLimitExceededError';
    this.retryAfterMs = retryAfterMs;
    Object.setPrototypeOf(this, RateLimitExceededError.prototype);
  }
}

/**
 * Parses durations such as:
 * - HTTP `Retry-After` integer seconds: "120" -> 120_000 ms
 * - Groq error message durations: "Please try again in 14m4.992s" -> 844_992 ms
 * - Simple seconds: "try again in 30s" -> 30_000 ms
 */
export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  errorMessage: string
): number | null {
  if (headerValue) {
    const seconds = Number(headerValue.trim());
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.round(seconds * 1000);
    }
  }

  const compound = errorMessage.match(/try again in\s+(?:(\d+)h)?(?:(\d+)m)?([\d.]+)s/i);
  if (compound) {
    const hours = Number(compound[1] ?? '0');
    const minutes = Number(compound[2] ?? '0');
    const seconds = Number(compound[3] ?? '0');
    const totalMs = (hours * 3600 + minutes * 60 + seconds) * 1000;
    if (Number.isFinite(totalMs) && totalMs > 0) {
      return Math.round(totalMs);
    }
  }

  return null;
}

export function isRateLimitError(error: unknown): boolean {
  if (error instanceof RateLimitExceededError) return true;
  if (typeof error === 'object' && error !== null && 'status' in error) {
    if ((error as { status?: unknown }).status === 429) return true;
  }
  const msg = error instanceof Error ? error.message : String(error);
  return msg.includes('429') || /rate_limit_exceeded/i.test(msg);
}
