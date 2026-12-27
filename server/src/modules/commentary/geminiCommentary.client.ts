import { GoogleGenAI } from '@google/genai';
import type { CommentaryGenerationClient } from './commentary.types';

export type GeminiErrorCode =
  | 'quota_or_rate_limit'
  | 'timeout'
  | 'auth_error'
  | 'model_unavailable'
  | 'bad_response'
  | 'provider_unavailable';

export class GeminiApiError extends Error {
  public readonly statusCode: number;
  public readonly code: GeminiErrorCode;
  public readonly retryAfterSeconds: number | null;

  constructor(
    message: string,
    statusCode: number,
    code: GeminiErrorCode,
    retryAfterSeconds: number | null = null
  ) {
    super(message);
    this.name = 'GeminiApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface GeminiCommentaryClientConfig {
  apiKey: string | undefined;
  model: string;
  timeoutMs: number;
  maxOutputChars?: number;
}

const DEFAULT_MAX_OUTPUT_CHARS = 400;

/**
 * Strips control characters, markdown fences, and caps length on generated commentary.
 */
export function sanitizeCommentaryOutput(raw: string, maxChars = DEFAULT_MAX_OUTPUT_CHARS): string {
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .trim();

  if (cleaned.length <= maxChars) {
    return cleaned;
  }
  const truncated = cleaned.slice(0, maxChars);
  const lastSpace = truncated.lastIndexOf(' ');
  return (lastSpace > maxChars * 0.6 ? truncated.slice(0, lastSpace) : truncated).trim();
}

function classifyGeminiError(error: unknown): GeminiApiError {
  if (error instanceof GeminiApiError) return error;

  const rawMsg = error instanceof Error ? error.message : String(error);
  const sanitizedMsg = rawMsg.replace(/AIza[0-9A-Za-z_-]+/g, '[redacted]');
  const statusMatch =
    (error as { status?: number; statusCode?: number } | null)?.status ??
    (error as { status?: number; statusCode?: number } | null)?.statusCode;

  if (/timeout|timed out|abort/i.test(sanitizedMsg)) {
    return new GeminiApiError('Gemini commentary request timed out.', 504, 'timeout');
  }

  if (statusMatch === 429 || /\b429\b|quota|RESOURCE_EXHAUSTED|rate.?limit/i.test(sanitizedMsg)) {
    const retryMatch = sanitizedMsg.match(/retry.?in\s+(\d+(?:\.\d+)?)\s*s/i);
    const retrySeconds = retryMatch ? Math.ceil(Number(retryMatch[1])) : 60;
    return new GeminiApiError(
      'Gemini API rate limit or quota exhausted.',
      429,
      'quota_or_rate_limit',
      retrySeconds
    );
  }

  if (
    statusMatch === 401 ||
    statusMatch === 403 ||
    /API_KEY_INVALID|permission.?denied|unauthenticated/i.test(sanitizedMsg)
  ) {
    return new GeminiApiError(
      'Gemini API authentication failed on server.',
      503,
      'auth_error'
    );
  }

  if (statusMatch === 404 || /model.?not.?found|NOT_FOUND/i.test(sanitizedMsg)) {
    return new GeminiApiError(
      'Configured Gemini model is unavailable.',
      503,
      'model_unavailable'
    );
  }

  return new GeminiApiError(
    'Gemini commentary service is temporarily unavailable.',
    503,
    'provider_unavailable'
  );
}

/**
 * Official `@google/genai` SDK client dedicated to live AI cricket commentary.
 *
 * - Keeps GEMINI_API_KEY strictly server-side.
 * - Uses bounded timeouts and never logs credentials or raw auth headers.
 * - Never performs automatic retry loops on quota exhaustion (429).
 */
export class GeminiCommentaryClient implements CommentaryGenerationClient {
  private readonly apiKey: string | undefined;
  public readonly model: string;
  private readonly timeoutMs: number;
  private readonly maxOutputChars: number;
  private sdk: GoogleGenAI | null = null;

  constructor(config: GeminiCommentaryClientConfig) {
    this.apiKey = config.apiKey?.trim() || undefined;
    this.model = config.model.trim();
    this.timeoutMs = config.timeoutMs;
    this.maxOutputChars = config.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS;
  }

  public isConfigured(): boolean {
    return Boolean(this.apiKey && this.model);
  }

  private getClient(): GoogleGenAI {
    if (!this.apiKey) {
      throw new GeminiApiError(
        'GEMINI_API_KEY is not configured.',
        503,
        'provider_unavailable'
      );
    }
    if (!this.sdk) {
      this.sdk = new GoogleGenAI({ apiKey: this.apiKey });
    }
    return this.sdk;
  }

  public async generateCommentary(params: {
    systemInstruction: string;
    prompt: string;
    maxOutputTokens?: number;
    temperature?: number;
  }): Promise<string> {
    const ai = this.getClient();

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      const handle = setTimeout(
        () => reject(new GeminiApiError('Gemini commentary request timed out.', 504, 'timeout')),
        this.timeoutMs
      );
      if (typeof handle.unref === 'function') handle.unref();
    });

    try {
      const requestPromise = ai.interactions.create({
        model: this.model,
        input: `${params.systemInstruction}\n\n${params.prompt}`,
      });

      const interaction = (await Promise.race([requestPromise, timeoutPromise])) as {
        output_text?: string;
        outputs?: Array<{ type?: string; text?: string }>;
      };

      const rawText =
        typeof interaction?.output_text === 'string' && interaction.output_text.trim().length > 0
          ? interaction.output_text
          : (interaction?.outputs ?? [])
              .filter((o) => o?.type === 'text' && typeof o.text === 'string')
              .map((o) => o.text!)
              .join(' ');

      const sanitized = sanitizeCommentaryOutput(rawText, this.maxOutputChars);
      if (!sanitized) {
        throw new GeminiApiError(
          'Gemini returned an empty commentary response.',
          502,
          'bad_response'
        );
      }

      return sanitized;
    } catch (error) {
      throw classifyGeminiError(error);
    }
  }
}
