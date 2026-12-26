import { GoogleGenAI } from '@google/genai';
import type { GroundingCitation } from './playerEnrichment.types';
import type { GroundedResearchResponse, WebResearchClient } from './researchClient.interface';

export type GeminiGroundedResponse = GroundedResearchResponse;

export interface GeminiClientConfig {
  apiKey: string | undefined;
  model: string;
  timeoutMs: number;
}

interface AnnotationLike {
  type?: string;
  url?: string;
  title?: string;
}

interface ContentBlockLike {
  type?: string;
  text?: string;
  annotations?: AnnotationLike[];
}

interface StepLike {
  type?: string;
  arguments?: { queries?: string[] };
  content?: ContentBlockLike[];
}

/**
 * Wrapper around the official `@google/genai` SDK using the Interactions API
 * with Google Search grounding enabled.
 *
 * Keeps GEMINI_API_KEY exclusively on the backend.
 */
export class GeminiSearchClient implements WebResearchClient {
  public readonly name = 'gemini_google_search' as const;
  private readonly apiKey: string | undefined;
  public readonly model: string;
  private readonly timeoutMs: number;
  private sdk: GoogleGenAI | null = null;

  constructor(config: GeminiClientConfig) {
    this.apiKey = config.apiKey?.trim() || undefined;
    this.model = config.model;
    this.timeoutMs = config.timeoutMs;
  }

  public isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  private getClient(): GoogleGenAI {
    if (!this.apiKey) {
      throw new Error('GEMINI_API_KEY is not configured');
    }
    if (!this.sdk) {
      this.sdk = new GoogleGenAI({ apiKey: this.apiKey });
    }
    return this.sdk;
  }

  public async runGroundedResearch(prompt: string): Promise<GeminiGroundedResponse> {
    const ai = this.getClient();

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      const handle = setTimeout(
        () => reject(new Error(`Gemini request timed out after ${this.timeoutMs}ms`)),
        this.timeoutMs
      );
      if (typeof handle.unref === 'function') handle.unref();
    });

    const requestPromise = ai.interactions.create({
      model: this.model,
      input: prompt,
      tools: [{ type: 'google_search' }],
    });

    const interaction = (await Promise.race([requestPromise, timeoutPromise])) as {
      output_text?: string;
      steps?: StepLike[];
    };

    const citations: GroundingCitation[] = [];
    const seenUrls = new Set<string>();
    const searchQueries: string[] = [];

    for (const step of interaction.steps ?? []) {
      if (step.type === 'google_search_call' && Array.isArray(step.arguments?.queries)) {
        searchQueries.push(...step.arguments.queries);
      }
      if (step.type === 'model_output' && Array.isArray(step.content)) {
        for (const block of step.content) {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url && !seenUrls.has(ann.url)) {
              seenUrls.add(ann.url);
              citations.push({
                title: ann.title || ann.url,
                url: ann.url,
              });
            }
          }
        }
      }
    }

    const text = (interaction.output_text ?? '').trim();
    if (!text) {
      throw new Error('Gemini returned an empty grounded response');
    }

    return {
      text,
      citations,
      searchQueries,
      model: this.model,
    };
  }
}
