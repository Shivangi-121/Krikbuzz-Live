import type {
  NormalizedCommentary,
  NormalizedLiveMatch,
  NormalizedMatchDetail,
  NormalizedPlayer,
  NormalizedScorecard,
  ProviderFetchResult,
} from '../cricketData.types';

/**
 * Abstraction for any legitimate cricket data provider.
 * Allows swapping Sportmonks for Entity Sport, CricketData.org, etc.
 * without rewriting sync, caching, fallback, or route logic.
 */
export interface CricketDataProvider {
  readonly name: string;
  isConfigured(): boolean;

  fetchLiveMatches(): Promise<ProviderFetchResult<NormalizedLiveMatch[]>>;
  fetchMatchDetails(externalId: string): Promise<ProviderFetchResult<NormalizedMatchDetail | null>>;
  fetchScorecard(externalId: string): Promise<ProviderFetchResult<NormalizedScorecard | null>>;
  fetchCommentary(externalId: string): Promise<ProviderFetchResult<NormalizedCommentary | null>>;
  fetchTeamsAndPlayers(externalId: string): Promise<ProviderFetchResult<NormalizedPlayer[]>>;
}
