import { apiClient } from './api';
import type {
  AICommentaryResponse,
  CricketDataStatusDTO,
  LiveMatchesApiResponse,
  NormalizedCommentary,
  NormalizedMatchDetail,
  NormalizedScorecard,
} from '../types/cricket';

export async function fetchCricketStatus(): Promise<CricketDataStatusDTO> {
  const response = await apiClient.get<CricketDataStatusDTO>('/api/cricket/status');
  return response.data;
}

export async function fetchCricketLiveMatches(): Promise<LiveMatchesApiResponse> {
  const response = await apiClient.get<LiveMatchesApiResponse>('/api/cricket/live-matches');
  return response.data;
}

export async function fetchCricketMatchDetail(matchId: string): Promise<NormalizedMatchDetail> {
  const response = await apiClient.get<{ match: NormalizedMatchDetail }>(
    `/api/cricket/matches/${encodeURIComponent(matchId)}`
  );
  return response.data.match;
}

export async function fetchCricketScorecard(matchId: string): Promise<NormalizedScorecard> {
  const response = await apiClient.get<{ scorecard: NormalizedScorecard }>(
    `/api/cricket/matches/${encodeURIComponent(matchId)}/scorecard`
  );
  return response.data.scorecard;
}

export async function fetchCricketCommentary(matchId: string): Promise<NormalizedCommentary> {
  const response = await apiClient.get<{ commentary: NormalizedCommentary }>(
    `/api/cricket/matches/${encodeURIComponent(matchId)}/commentary`
  );
  return response.data.commentary;
}

export async function fetchMatchAICommentary(matchId: string): Promise<AICommentaryResponse> {
  const response = await apiClient.get<AICommentaryResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/commentary/ai`
  );
  return response.data;
}

export interface PlayerEnrichmentResponse {
  matchId: string;
  provider: string;
  model: string | null;
  searchGroundingUsed: boolean;
  cached: boolean;
  teams: Array<{
    teamId: string;
    teamName: string;
    captain: {
      playerId: string;
      name: string;
      designation: string;
      playingRole: string | null;
      imageUrl: string | null;
    } | null;
    verificationStatus: 'VERIFIED' | 'PARTIAL' | 'UNVERIFIED' | 'UNAVAILABLE';
  }>;
}

export async function fetchPlayerEnrichment(matchId: string): Promise<PlayerEnrichmentResponse> {
  const response = await apiClient.get<PlayerEnrichmentResponse>(
    `/api/cricket/matches/${encodeURIComponent(matchId)}/player-enrichment`
  );
  return response.data;
}
