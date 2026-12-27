import { apiClient } from './api';

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface PredictionDTO {
  id: string;
  userId: string;
  userName: string;
  matchId: string;
  inningsNumber: number;
  overNumber: number;
  bucket: PredictionBucket;
  points: number;
  actualRuns?: number | null;
  settledAt?: string | null;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  totalPoints: number;
  predictionsCount: number;
}

export interface LeaderboardResponse {
  matchId: string;
  leaderboard: LeaderboardEntry[];
}

export interface ChatMessageItem {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  moderationStatus: 'APPROVED' | 'REJECTED';
  moderationSource: 'ai' | 'rule_fallback';
  createdAt: string;
}

export interface AskMatchResponse {
  answer: string;
  source: string;
  aiUsed: boolean;
  model: string | null;
  provider?: 'groq' | 'gemini' | null;
  fallbackUsed?: boolean;
  cacheHit?: boolean;
}

export async function fetchLeaderboard(matchId: string): Promise<LeaderboardResponse> {
  const res = await apiClient.get<LeaderboardResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
  );
  return res.data;
}

export async function submitPrediction(
  matchId: string,
  input: { inningsNumber: number; overNumber: number; bucket: PredictionBucket }
): Promise<PredictionDTO> {
  const res = await apiClient.post<{ prediction: PredictionDTO }>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions`,
    input
  );
  return res.data.prediction;
}

export async function fetchChatHistory(matchId: string): Promise<ChatMessageItem[]> {
  const res = await apiClient.get<{ messages: ChatMessageItem[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/chat`
  );
  return res.data.messages;
}

export async function postChatMessage(matchId: string, text: string): Promise<ChatMessageItem> {
  const res = await apiClient.post<{ message: ChatMessageItem }>(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
    { text }
  );
  return res.data.message;
}

export async function askTheMatch(
  matchId: string,
  question: string
): Promise<AskMatchResponse> {
  const res = await apiClient.post<AskMatchResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/ask`,
    { question },
    { timeout: 20_000 }
  );
  return res.data;
}
