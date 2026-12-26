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

export interface GroqClientConfig {
  apiKey: string | undefined;
  baseUrl: string;
  model: string;
  timeoutMs: number;
}

/**
 * Minimal, dependency-free Groq OpenAI-compatible client.
 * Keeps GROQ_API_KEY strictly server-side and never logs credentials or prompts containing secrets.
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
      throw new Error('GROQ_API_KEY is not configured');
    }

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

      if (!response.ok) {
        throw new Error(`Groq API request failed with status ${response.status}`);
      }

      const json: unknown = await response.json();
      const parsed = groqResponseSchema.safeParse(json);
      if (!parsed.success) {
        throw new Error('Invalid response structure returned by Groq API');
      }

      return parsed.data.choices[0].message.content.trim();
    } finally {
      clearTimeout(timer);
    }
  }
}
