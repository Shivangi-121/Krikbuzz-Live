import { randomUUID } from 'crypto';
import { z } from 'zod';
import type { GroqCompletionOptions } from './ai.types';

const groqResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string(),
        }),
      })
    )
    .min(1),
});

export type GroqErrorCode =
  | 'rpd_exhausted'
  | 'tpd_exhausted'
  | 'rate_limited'
  | 'unknown_rate_limit'
  | 'timeout'
  | 'auth_error'
  | 'model_unavailable'
  | 'bad_response'
  | 'provider_unavailable';

export class GroqApiError extends Error {
  public readonly statusCode: number;
  public readonly code: GroqErrorCode;
  public readonly retryAfter: string | undefined;

  constructor(
    message: string,
    statusCode: number,
    code: GroqErrorCode,
    retryAfter?: string
  ) {
    super(message);
    this.name = 'GroqApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export interface GroqClientConfig {
  apiKey: string | undefined;
  baseUrl: string;
  model: string;
  timeoutMs: number;
}

function logDiagnostic(fields: {
  requestId: string;
  model: string;
  status: number | 'timeout' | 'network_error';
  durationMs: number;
  code: string;
  headers?: Headers;
  errorType?: string;
  errorCode?: string;
}): void {
  const parts = [
    `[Groq]`,
    `requestId=${fields.requestId}`,
    `model=${fields.model}`,
    `status=${fields.status}`,
    `durationMs=${fields.durationMs}`,
    `retries=0`,
    `code=${fields.code}`,
  ];
  if (fields.errorType) parts.push(`error.type=${fields.errorType}`);
  if (fields.errorCode) parts.push(`error.code=${fields.errorCode}`);
  if (fields.headers) {
    const rawHeaderNames = [
      'x-ratelimit-limit-requests',
      'x-ratelimit-remaining-requests',
      'x-ratelimit-reset-requests',
      'x-ratelimit-limit-tokens',
      'x-ratelimit-remaining-tokens',
      'x-ratelimit-reset-tokens',
      'retry-after',
    ];
    for (const name of rawHeaderNames) {
      const value = fields.headers.get(name);
      if (value !== null) parts.push(`${name}=${value}`);
    }
  }
  console.log(parts.join(' '));
}

function formatRetryWaitHint(retryAfter: string | undefined): string {
  const retrySeconds =
    retryAfter && /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter.trim()) : null;
  if (retrySeconds === null || retrySeconds <= 0) {
    return ' Please try again later.';
  }
  if (retrySeconds >= 60) {
    const mins = Math.ceil(retrySeconds / 60);
    return ` Please try again in about ${mins} minute${mins === 1 ? '' : 's'}.`;
  }
  return ` Please try again in ${retrySeconds} second${retrySeconds === 1 ? '' : 's'}.`;
}

/**
 * Minimal, dependency-free Groq OpenAI-compatible client.
 *
 * Guarantees:
 * - Strictly ONE outbound HTTP call per invocation (zero automatic retries).
 * - Keeps GROQ_API_KEY strictly server-side; never logs keys, auth headers, or prompts.
 * - Accurately distinguishes daily RPD/TPD quota exhaustion from temporary RPM/TPM limits.
 */
export class GroqClient {
  private readonly apiKey: string | undefined;
  private readonly baseUrl: string;
  public readonly model: string;
  private readonly timeoutMs: number;

  constructor(config: GroqClientConfig) {
    this.apiKey = config.apiKey?.trim() || undefined;
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.model = config.model;
    this.timeoutMs = config.timeoutMs;
  }

  public isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  public async createChatCompletion(options: GroqCompletionOptions): Promise<string> {
    if (!this.apiKey) {
      throw new GroqApiError(
        'AI provider is not configured on the server.',
        503,
        'provider_unavailable'
      );
    }

    const requestId = `groq-${randomUUID().slice(0, 8)}`;
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages: options.messages,
          temperature: options.temperature ?? 0.3,
          max_tokens: options.maxTokens ?? 256,
        }),
        signal: controller.signal,
      });

      const durationMs = Date.now() - startedAt;

      if (!response.ok) {
        if (response.status === 429) {
          const retryAfter = response.headers.get('retry-after') ?? undefined;
          const remainingRequests = response.headers.get('x-ratelimit-remaining-requests');
          const rawErrText = await response.text().catch(() => '');
          let errorType: string | undefined;
          let errorCode: string | undefined;
          let errorMessage = rawErrText;
          try {
            const parsedErr = JSON.parse(rawErrText) as {
              error?: { message?: string; type?: string; code?: string };
            };
            errorType = parsedErr?.error?.type;
            errorCode = parsedErr?.error?.code;
            errorMessage = parsedErr?.error?.message ?? rawErrText;
          } catch {
            // Leave raw text fallback when body is not JSON.
          }

          const mentionsRpd = /\bRPD\b|requests?\s+per\s+day/i.test(errorMessage);
          const mentionsTpd = /\bTPD\b|tokens?\s+per\s+day/i.test(errorMessage);
          const mentionsRpmOrTpm = /\bRPM\b|\bTPM\b|requests?\s+per\s+minute|tokens?\s+per\s+minute/i.test(
            errorMessage
          );

          // Only classify as RPD exhausted when message AND header agree.
          if (mentionsRpd && remainingRequests === '0') {
            logDiagnostic({
              requestId,
              model: this.model,
              status: 429,
              durationMs,
              code: 'rpd_exhausted',
              headers: response.headers,
              errorType,
              errorCode,
            });
            throw new GroqApiError(
              'AI provider daily request limit (RPD) is exhausted for this model. Please try again later or upgrade the Groq plan.',
              429,
              'rpd_exhausted',
              retryAfter
            );
          }

          // Only classify as TPD exhausted when explicitly reported (TPM header is separate).
          if (mentionsTpd) {
            logDiagnostic({
              requestId,
              model: this.model,
              status: 429,
              durationMs,
              code: 'tpd_exhausted',
              headers: response.headers,
              errorType,
              errorCode,
            });
            throw new GroqApiError(
              `AI provider daily token limit (TPD) is exhausted for this model.${formatRetryWaitHint(retryAfter)}`,
              429,
              'tpd_exhausted',
              retryAfter
            );
          }

          if (mentionsRpmOrTpm) {
            logDiagnostic({
              requestId,
              model: this.model,
              status: 429,
              durationMs,
              code: 'rate_limited',
              headers: response.headers,
              errorType,
              errorCode,
            });
            throw new GroqApiError(
              `AI provider temporary rate limit reached.${formatRetryWaitHint(retryAfter)}`,
              429,
              'rate_limited',
              retryAfter
            );
          }

          // Evidence is contradictory or insufficient — classify honestly as unknown_rate_limit.
          logDiagnostic({
            requestId,
            model: this.model,
            status: 429,
            durationMs,
            code: 'unknown_rate_limit',
            headers: response.headers,
            errorType,
            errorCode,
          });
          throw new GroqApiError(
            'AI provider rate limit reached. Please try again later.',
            429,
            'unknown_rate_limit',
            retryAfter
          );
        }

        if (response.status === 401 || response.status === 403) {
          logDiagnostic({
            requestId,
            model: this.model,
            status: response.status,
            durationMs,
            code: 'auth_error',
            headers: response.headers,
          });
          throw new GroqApiError(
            'AI provider authentication failed on server.',
            503,
            'auth_error'
          );
        }

        if (response.status === 404) {
          logDiagnostic({
            requestId,
            model: this.model,
            status: 404,
            durationMs,
            code: 'model_unavailable',
            headers: response.headers,
          });
          throw new GroqApiError(
            'Configured AI model is currently unavailable.',
            503,
            'model_unavailable'
          );
        }

        logDiagnostic({
          requestId,
          model: this.model,
          status: response.status,
          durationMs,
          code: 'provider_unavailable',
          headers: response.headers,
        });
        throw new GroqApiError(
          'AI provider is temporarily unavailable.',
          503,
          'provider_unavailable'
        );
      }

      const json: unknown = await response.json();
      const parsed = groqResponseSchema.safeParse(json);
      if (!parsed.success) {
        logDiagnostic({
          requestId,
          model: this.model,
          status: response.status,
          durationMs,
          code: 'bad_response',
          headers: response.headers,
        });
        throw new GroqApiError(
          'Invalid response structure returned by AI provider.',
          502,
          'bad_response'
        );
      }

      const content = parsed.data.choices[0].message.content.trim();
      if (!content) {
        logDiagnostic({
          requestId,
          model: this.model,
          status: response.status,
          durationMs,
          code: 'empty_response',
          headers: response.headers,
        });
        throw new GroqApiError(
          'AI provider returned an empty response.',
          502,
          'bad_response'
        );
      }

      logDiagnostic({
        requestId,
        model: this.model,
        status: response.status,
        durationMs,
        code: 'ok',
        headers: response.headers,
      });
      return content;
    } catch (error) {
      if (error instanceof GroqApiError) {
        throw error;
      }
      const durationMs = Date.now() - startedAt;
      if (error instanceof Error && error.name === 'AbortError') {
        logDiagnostic({
          requestId,
          model: this.model,
          status: 'timeout',
          durationMs,
          code: 'timeout',
        });
        throw new GroqApiError(
          'AI provider request timed out. Please try again.',
          504,
          'timeout'
        );
      }
      logDiagnostic({
        requestId,
        model: this.model,
        status: 'network_error',
        durationMs,
        code: 'provider_unavailable',
      });
      throw new GroqApiError(
        'Unable to reach AI provider right now. Please try again later.',
        503,
        'provider_unavailable'
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
