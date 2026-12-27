export interface GroqChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface GroqCompletionOptions {
  messages: GroqChatMessage[];
  temperature?: number;
  maxTokens?: number;
}

export interface VerifiedBallEventInput {
  eventKey: string;
  battingTeam: string;
  bowlingTeam: string;
  inningsNumber: number;
  overNumber: number;
  ballInOver: number;
  batsmanRuns: number;
  extraRuns: number;
  extraType: string | null;
  isWicket: boolean;
  wicketType: string | null;
}

export interface GeneratedAICommentary {
  eventKey: string;
  text: string;
  source: 'ai_generated';
  model: string;
  generatedAt: string;
}

export interface VerifiedMatchFacts {
  matchId: string;
  title: string;
  status: string;
  statusText: string | null;
  tournament: string | null;
  format: string | null;
  venue: string | null;
  currentInnings: number;
  inningsSummary: Array<{
    inningsNumber: number;
    teamName: string;
    runs: number;
    wickets: number;
    overs: string;
    runRate: string | null;
  }>;
  topBatter: {
    name: string;
    runs: number;
    balls: number;
    fours: number;
    sixes: number;
    strikeRate: string | null;
  } | null;
  topBowler: {
    name: string;
    wickets: number;
    runs: number;
    overs: string;
    economy: string | null;
  } | null;
  target: number | null;
  requiredRunRate: string | null;
}

export interface AskTheMatchResponse {
  answer: string;
  source: 'verified_match_data';
  aiUsed: boolean;
  model: string | null;
  provider?: 'groq' | 'gemini' | null;
  fallbackUsed?: boolean;
  cacheHit?: boolean;
}
