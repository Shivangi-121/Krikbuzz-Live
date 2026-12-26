import type { GroundingCitation } from './playerEnrichment.types';

export type ResearchProviderName = 'groq_browser_search' | 'gemini_google_search';

export interface GroundedResearchResponse {
  text: string;
  citations: GroundingCitation[];
  searchQueries: string[];
  model: string;
}

/**
 * Provider-agnostic abstraction for web-grounded cricket player research.
 * Allows switching between Groq `browser_search` and Gemini `google_search`
 * without rewriting caching, verification, image validation, or routes.
 */
export interface WebResearchClient {
  readonly name: ResearchProviderName;
  readonly model: string;
  isConfigured(): boolean;
  runGroundedResearch(prompt: string): Promise<GroundedResearchResponse>;
}
