export type CommentaryLanguage = 'english' | 'hindi' | 'hinglish';

export type CommentaryPolicy = 'highlights' | 'all';

export type CommentaryEventType =
  | 'WICKET'
  | 'SIX'
  | 'FOUR'
  | 'END_OF_OVER'
  | 'WIDE'
  | 'NO_BALL'
  | 'BYE'
  | 'LEG_BYE'
  | 'DOT'
  | 'RUNS';

export type DeliveryExtraType = 'WIDE' | 'NO_BALL' | 'BYE' | 'LEG_BYE';

/**
 * Normalized verified delivery-event contract.
 * Contains ONLY verified fields supplied by a provider or persisted demo simulator.
 * Never invent batter, bowler, wicket, or delivery identifiers.
 */
export interface NormalizedDeliveryEvent {
  matchId: string;
  externalMatchId: string | null;
  inningsNumber: number;
  overNumber: number;
  ballNumber: number;
  providerDeliveryId: string | null;
  battingTeam: string;
  bowlingTeam: string;
  batter: string | null;
  bowler: string | null;
  batsmanRuns: number;
  extraRuns: number;
  totalRuns: number;
  extraType: DeliveryExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  isEndOfOver: boolean;
  eventTimestamp: string | null;
  sourceProvider: string;
  seq?: number;
}

export interface PersistedAICommentaryRecord {
  eventKey: string;
  matchId: string;
  inningsNumber: number;
  overNumber: number;
  ballNumber: number;
  seq: number | null;
  eventType: CommentaryEventType;
  text: string;
  language: CommentaryLanguage;
  provider: 'gemini';
  model: string;
  source: 'ai_generated';
  sourceProvider: string;
  createdAt: string;
}

export interface CommentaryEngineStatus {
  enabled: boolean;
  configured: boolean;
  provider: 'gemini';
  model: string;
  language: CommentaryLanguage;
  policy: CommentaryPolicy;
  demoEnabled: boolean;
  maxConcurrency: number;
  maxQueueSize: number;
  maxPerMatch: number;
  queueDepth: number;
  activeRequests: number;
  cooldownUntil: string | null;
  generatedCount: number;
  skippedCount: number;
  rejectedCount: number;
  lastRejectionReason: string | null;
  failedCount: number;
}

export interface CommentaryGenerationClient {
  readonly model: string;
  isConfigured(): boolean;
  generateCommentary(params: {
    systemInstruction: string;
    prompt: string;
    maxOutputTokens?: number;
    temperature?: number;
  }): Promise<string>;
}
