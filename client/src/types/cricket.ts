export type MatchDataSource = 'LIVE_PROVIDER' | 'DEMO_SIMULATOR';

export type NormalizedMatchStatus = 'UPCOMING' | 'LIVE' | 'COMPLETED' | 'ABANDONED';

export type ProviderConnectionStatus = 'UNCONFIGURED' | 'HEALTHY' | 'ERROR' | 'RATE_LIMITED';

export interface NormalizedCaptain {
  id: string;
  name: string;
  imageUrl: string | null;
  role?: 'Captain';
}

export interface NormalizedTeam {
  id: string;
  name: string;
  code: string;
  logoUrl: string | null;
  captain?: NormalizedCaptain | null;
}

export interface NormalizedInningsScore {
  inningsNumber: number;
  teamId: string;
  teamName: string;
  teamCode: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: string | null;
}

export interface NormalizedLiveMatch {
  provider: string;
  externalId: string;
  title: string;
  teamA: NormalizedTeam;
  teamB: NormalizedTeam;
  tournament: string | null;
  format: string | null;
  venue: string | null;
  status: NormalizedMatchStatus;
  statusText: string | null;
  currentInnings: number;
  battingTeam: string | null;
  bowlingTeam: string | null;
  score: number | null;
  wickets: number | null;
  overs: string | null;
  runRate: string | null;
  requiredRunRate: string | null;
  target: number | null;
  innings: NormalizedInningsScore[];
  startedAt: string | null;
  lastSyncedAt: string;
}

export interface NormalizedBatterRow {
  playerId: string;
  playerName: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: string | null;
  dismissal: string | null;
  isActive: boolean;
}

export interface NormalizedBowlerRow {
  playerId: string;
  playerName: string;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  economy: string | null;
}

export interface NormalizedScorecardInnings {
  inningsNumber: number;
  battingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  batting: NormalizedBatterRow[];
  bowling: NormalizedBowlerRow[];
}

export interface NormalizedScorecard {
  provider: string;
  externalId: string;
  innings: NormalizedScorecardInnings[];
  lastSyncedAt: string;
}

export interface NormalizedCommentaryEvent {
  externalEventId: string;
  inningsNumber: number;
  overNumber: number;
  ballInOver: number;
  runs: number;
  extraRuns: number;
  isWicket: boolean;
  isBoundary: boolean;
  isFour: boolean;
  isSix: boolean;
  commentary: string | null;
  commentarySource: 'provider' | null;
  timestamp: string | null;
}

export interface NormalizedCommentary {
  provider: string;
  externalId: string;
  available: boolean;
  message: string | null;
  events: NormalizedCommentaryEvent[];
  lastSyncedAt: string;
}

export type AICommentaryLanguage = 'english' | 'hindi' | 'hinglish';

export interface AICommentaryEvent {
  eventKey: string;
  matchId: string;
  inningsNumber: number;
  overNumber: number;
  ballNumber: number;
  seq: number | null;
  eventType: string;
  text: string;
  language: AICommentaryLanguage;
  provider: 'gemini';
  model: string;
  source: 'ai_generated';
  sourceProvider: string;
  createdAt: string;
}

export interface AICommentaryResponse {
  matchId: string;
  provider: 'gemini';
  available: boolean;
  message: string | null;
  events: AICommentaryEvent[];
}

export interface NormalizedPlayer {
  id: string;
  name: string;
  teamId: string;
  role: string | null;
}

export interface NormalizedMatchDetail extends NormalizedLiveMatch {
  players: NormalizedPlayer[];
}

export interface CricketDataStatusDTO {
  provider: string;
  providerStatus: ProviderConnectionStatus;
  credentialsConfigured: boolean;
  lastSuccessfulSyncAt: string | null;
  lastAttemptAt: string | null;
  liveMatchCount: number;
  demoFallbackActive: boolean;
  isStale: boolean;
  syncIntervalMs: number;
  errorMessage: string | null;
  rateLimitRemaining: number | null;
}

export interface LiveMatchesApiResponse {
  matchSource?: MatchDataSource;
  source: 'provider' | 'stale_provider' | 'demo_fallback' | 'error';
  providerStatus: ProviderConnectionStatus;
  demoFallbackActive: boolean;
  isStale: boolean;
  lastSuccessfulSyncAt: string | null;
  errorMessage: string | null;
  matches: NormalizedLiveMatch[];
}
