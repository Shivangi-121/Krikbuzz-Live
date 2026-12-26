import { apiClient } from './api';
import type { BallsResponse, MatchesResponse } from '../types/match';

/**
 * Fetches all matches with their current innings score, wickets, and overs.
 */
export async function fetchMatches(): Promise<MatchesResponse> {
  const response = await apiClient.get<MatchesResponse>('/api/matches');
  return response.data;
}

/**
 * Fetches persisted ball events for a match strictly after `since`.
 */
export async function fetchMatchBalls(
  matchId: string,
  since = 0,
  limit = 100
): Promise<BallsResponse> {
  const response = await apiClient.get<BallsResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/balls`,
    { params: { since, limit } }
  );
  return response.data;
}
