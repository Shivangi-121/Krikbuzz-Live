import {
  mapSportmonksCommentary,
  mapSportmonksFixtureToLiveMatch,
  mapSportmonksMatchDetail,
  mapSportmonksPlayers,
  mapSportmonksScorecard,
  sportmonksFixturesEnvelopeSchema,
  sportmonksSingleFixtureEnvelopeSchema,
} from '../cricketData.mapper';
import type {
  NormalizedCommentary,
  NormalizedLiveMatch,
  NormalizedMatchDetail,
  NormalizedPlayer,
  NormalizedScorecard,
  ProviderFetchResult,
} from '../cricketData.types';
import type { CricketDataProvider } from './cricketProvider.interface';

export class ProviderRequestError extends Error {
  public readonly statusCode: number | null;
  public readonly isRateLimited: boolean;

  constructor(message: string, statusCode: number | null = null, isRateLimited = false) {
    super(message);
    this.name = 'ProviderRequestError';
    this.statusCode = statusCode;
    this.isRateLimited = isRateLimited;
    Object.setPrototypeOf(this, ProviderRequestError.prototype);
  }
}

export interface SportmonksProviderOptions {
  baseUrl: string;
  apiToken: string | undefined;
  timeoutMs: number;
  maxRetries?: number;
  baseBackoffMs?: number;
}

const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_BASE_BACKOFF_MS = 500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRateLimitRemaining(headers: Headers): number | null {
  const raw = headers.get('x-ratelimit-remaining');
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseRetryAfterMs(headers: Headers): number | null {
  const raw = headers.get('retry-after');
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 30000);
  }
  return null;
}

/**
 * Sportmonks Cricket API v2 adapter.
 *
 * Sportmonks v2 authenticates via the `api_token` query parameter.
 * Request URLs and tokens are never logged or included in error messages.
 */
export class SportmonksProvider implements CricketDataProvider {
  public readonly name = 'sportmonks';
  private readonly baseUrl: string;
  private readonly apiToken: string | undefined;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;

  constructor(options: SportmonksProviderOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiToken = options.apiToken?.trim() || undefined;
    this.timeoutMs = options.timeoutMs;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
  }

  public isConfigured(): boolean {
    return Boolean(this.apiToken);
  }

  private async requestJson(path: string, include?: string): Promise<ProviderFetchResult<unknown>> {
    if (!this.apiToken) {
      throw new ProviderRequestError('Cricket data provider API token is not configured');
    }

    const url = new URL(`${this.baseUrl}/${path.replace(/^\/+/, '')}`);
    url.searchParams.set('api_token', this.apiToken);
    if (include) {
      url.searchParams.set('include', include);
    }

    let lastError: unknown = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const response = await fetch(url.toString(), {
          method: 'GET',
          headers: {
            Accept: 'application/json',
          },
          signal: controller.signal,
        });

        const rateLimitRemaining = parseRateLimitRemaining(response.headers);

        if (response.status === 429) {
          const retryMs =
            parseRetryAfterMs(response.headers) ?? this.baseBackoffMs * 2 ** attempt;
          if (attempt < this.maxRetries) {
            await sleep(retryMs);
            continue;
          }
          throw new ProviderRequestError(
            'Cricket data provider rate limit exceeded',
            429,
            true
          );
        }

        if (response.status >= 500) {
          if (attempt < this.maxRetries) {
            await sleep(this.baseBackoffMs * 2 ** attempt);
            continue;
          }
          throw new ProviderRequestError(
            `Cricket data provider returned server error (${response.status})`,
            response.status
          );
        }

        if (!response.ok) {
          throw new ProviderRequestError(
            `Cricket data provider request failed (${response.status})`,
            response.status
          );
        }

        const json: unknown = await response.json();
        return { data: json, rateLimitRemaining };
      } catch (error) {
        if (error instanceof ProviderRequestError) {
          throw error;
        }
        lastError = error;
        if (attempt < this.maxRetries) {
          await sleep(this.baseBackoffMs * 2 ** attempt);
          continue;
        }
      } finally {
        clearTimeout(timeoutHandle);
      }
    }

    const message =
      lastError instanceof Error && lastError.name === 'AbortError'
        ? 'Cricket data provider request timed out'
        : 'Unable to reach cricket data provider';
    throw new ProviderRequestError(message, null);
  }

  public async fetchLiveMatches(): Promise<ProviderFetchResult<NormalizedLiveMatch[]>> {
    const syncedAt = new Date().toISOString();
    const { data, rateLimitRemaining } = await this.requestJson(
      '/livescores',
      'runs,localteam,visitorteam,league,venue'
    );

    const parsed = sportmonksFixturesEnvelopeSchema.safeParse(data);
    if (!parsed.success) {
      throw new ProviderRequestError('Invalid live matches response format from provider');
    }

    const matches = parsed.data.data
      .map((fixture) => mapSportmonksFixtureToLiveMatch(fixture, syncedAt))
      .filter((match) => match.status === 'LIVE');

    return { data: matches, rateLimitRemaining };
  }

  public async fetchMatchDetails(
    externalId: string
  ): Promise<ProviderFetchResult<NormalizedMatchDetail | null>> {
    const syncedAt = new Date().toISOString();
    const { data, rateLimitRemaining } = await this.requestJson(
      `/fixtures/${encodeURIComponent(externalId)}`,
      'runs,localteam,visitorteam,league,venue,lineup'
    );

    const parsed = sportmonksSingleFixtureEnvelopeSchema.safeParse(data);
    if (!parsed.success) {
      throw new ProviderRequestError('Invalid match detail response format from provider');
    }

    if (!parsed.data.data) {
      return { data: null, rateLimitRemaining };
    }

    return {
      data: mapSportmonksMatchDetail(parsed.data.data, syncedAt),
      rateLimitRemaining,
    };
  }

  public async fetchScorecard(
    externalId: string
  ): Promise<ProviderFetchResult<NormalizedScorecard | null>> {
    const syncedAt = new Date().toISOString();
    const { data, rateLimitRemaining } = await this.requestJson(
      `/fixtures/${encodeURIComponent(externalId)}`,
      'runs,localteam,visitorteam,batting.batsman,batting.result,bowling.bowler'
    );

    const parsed = sportmonksSingleFixtureEnvelopeSchema.safeParse(data);
    if (!parsed.success) {
      throw new ProviderRequestError('Invalid scorecard response format from provider');
    }

    if (!parsed.data.data) {
      return { data: null, rateLimitRemaining };
    }

    return {
      data: mapSportmonksScorecard(parsed.data.data, syncedAt),
      rateLimitRemaining,
    };
  }

  public async fetchCommentary(
    externalId: string
  ): Promise<ProviderFetchResult<NormalizedCommentary | null>> {
    const syncedAt = new Date().toISOString();
    const { data, rateLimitRemaining } = await this.requestJson(
      `/fixtures/${encodeURIComponent(externalId)}`,
      'balls.score'
    );

    const parsed = sportmonksSingleFixtureEnvelopeSchema.safeParse(data);
    if (!parsed.success) {
      throw new ProviderRequestError('Invalid commentary response format from provider');
    }

    if (!parsed.data.data) {
      return { data: null, rateLimitRemaining };
    }

    return {
      data: mapSportmonksCommentary(parsed.data.data, syncedAt),
      rateLimitRemaining,
    };
  }

  public async fetchTeamsAndPlayers(
    externalId: string
  ): Promise<ProviderFetchResult<NormalizedPlayer[]>> {
    const { data, rateLimitRemaining } = await this.requestJson(
      `/fixtures/${encodeURIComponent(externalId)}`,
      'lineup'
    );

    const parsed = sportmonksSingleFixtureEnvelopeSchema.safeParse(data);
    if (!parsed.success) {
      throw new ProviderRequestError('Invalid lineup response format from provider');
    }

    if (!parsed.data.data) {
      return { data: [], rateLimitRemaining };
    }

    return {
      data: mapSportmonksPlayers(parsed.data.data),
      rateLimitRemaining,
    };
  }
}
