import { Groq } from 'groq-sdk';
import { isRateLimitError, parseRetryAfterMs, RateLimitExceededError } from './playerEnrichment.errors';
import type { GroundingCitation } from './playerEnrichment.types';
import type { GroundedResearchResponse, WebResearchClient } from './researchClient.interface';

export interface GroqResearchClientConfig {
  apiKey: string | undefined;
  model: string;
  timeoutMs: number;
}

function extractUrlsAsCitations(text: string): GroundingCitation[] {
  const matches = text.match(/https:\/\/[^\s"'<>)\]]+/g) ?? [];
  const seen = new Set<string>();
  const citations: GroundingCitation[] = [];

  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:]+$/, '');
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    try {
      const host = new URL(cleaned).hostname;
      citations.push({ title: host, url: cleaned });
    } catch {
      // Ignore malformed URLs
    }
  }

  return citations;
}

/**
 * Official Groq SDK client using Groq's built-in server-side `browser_search` tool.
 *
 * Uses a dedicated `GROQ_RESEARCH_API_KEY` so the primary `GROQ_API_KEY`
 * (Ask the Match / AI commentary) remains completely separate.
 */
export class GroqResearchClient implements WebResearchClient {
  public readonly name = 'groq_browser_search' as const;
  public readonly model: string;
  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;
  private sdk: Groq | null = null;

  constructor(config: GroqResearchClientConfig) {
    this.apiKey = config.apiKey?.trim() || undefined;
    this.model = config.model;
    this.timeoutMs = config.timeoutMs;
  }

  public isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  private getClient(): Groq {
    if (!this.apiKey) {
      throw new Error('GROQ_RESEARCH_API_KEY is not configured');
    }
    if (!this.sdk) {
      this.sdk = new Groq({ apiKey: this.apiKey, timeout: this.timeoutMs });
    }
    return this.sdk;
  }

  public async runGroundedResearch(prompt: string): Promise<GroundedResearchResponse> {
    const groq = this.getClient();

    // Note: Groq's built-in `browser_search` is incompatible with `response_format` JSON mode.
    let completion: Groq.Chat.ChatCompletion;
    try {
      completion = await groq.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: 'system',
            content:
              'You are a factual cricket researcher. Always use browser_search to verify current match-specific captains and official sources. Never invent player names, image URLs, or citations. Inside your JSON output, write full https:// URLs in `profileSourceUrl`, `imageUrl` (direct image only, else null), and `imageSourceUrl` — never use bracketed footnote markers like 【3†L5-L7】.',
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        temperature: 0.2,
        max_completion_tokens: 1500,
        tools: [{ type: 'browser_search' } as unknown as Groq.Chat.ChatCompletionTool],
        tool_choice: 'auto',
      });
    } catch (error) {
      if (isRateLimitError(error)) {
        const msg = error instanceof Error ? error.message : String(error);
        const headers =
          typeof error === 'object' && error !== null && 'headers' in error
            ? (error as { headers?: Headers }).headers
            : undefined;
        const retryHeader = headers?.get?.('retry-after') ?? null;
        throw new RateLimitExceededError(
          `Groq research rate limit exceeded`,
          parseRetryAfterMs(retryHeader, msg)
        );
      }
      throw error;
    }

    const message = completion.choices[0]?.message;
    const text = (message?.content ?? '').trim();
    if (!text) {
      throw new Error('Groq browser_search returned an empty response');
    }

    const citations = extractUrlsAsCitations(text);

    return {
      text,
      citations,
      searchQueries: [],
      model: this.model,
    };
  }
}
