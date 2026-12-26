import { evaluateCrossProviderMatch } from './commentary/matchMatcher';
import type {
  NormalizedCaptain,
  NormalizedMatchDetail,
} from './cricketData.types';
import { sportmonksFixturesEnvelopeSchema } from './cricketData.mapper';

export interface CaptainLookupResult {
  teamACaptain: NormalizedCaptain | null;
  teamBCaptain: NormalizedCaptain | null;
  sourceProvider: string | null;
  confidence: number;
  matchedExternalId: string | null;
}

export interface CaptainEnrichmentOptions {
  baseUrl: string;
  apiToken: string | undefined;
  timeoutMs: number;
  cacheTtlMs?: number;
}

interface CacheEntry {
  result: CaptainLookupResult;
  expiresAt: number;
}

const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MISS_CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes

function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Supplementary captain & player portrait enrichment service backed by Sportmonks Cricket API v2.
 *
 * Uses confidence-based cross-provider matching (`evaluateCrossProviderMatch`, threshold >= 0.75)
 * so a captain from the wrong match or wrong team is NEVER attached.
 */
export class CaptainEnrichmentService {
  private readonly baseUrl: string;
  private readonly apiToken: string | undefined;
  private readonly timeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(options: CaptainEnrichmentOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiToken = options.apiToken?.trim() || undefined;
    this.timeoutMs = options.timeoutMs;
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  }

  public isConfigured(): boolean {
    return Boolean(this.apiToken);
  }

  /**
   * Enriches a match detail object with verified captain metadata & portraits when available.
   * Never mutates inputs; never throws if supplementary provider fails.
   */
  public async enrichMatchDetail(match: NormalizedMatchDetail): Promise<NormalizedMatchDetail> {
    // If both teams already have verified captain info from the primary provider, skip lookup.
    if (match.teamA.captain && match.teamB.captain) {
      return match;
    }

    if (!this.apiToken) {
      return match;
    }

    const cacheKey = `${match.provider}:${match.externalId}`;
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return this.applyResult(match, cached.result);
    }

    try {
      const result = await this.lookupFromSportmonks(match);
      const ttl =
        result.teamACaptain || result.teamBCaptain ? this.cacheTtlMs : MISS_CACHE_TTL_MS;
      this.cache.set(cacheKey, { result, expiresAt: Date.now() + ttl });
      return this.applyResult(match, result);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.warn(`[CaptainEnrichment] Lookup failed for ${cacheKey}: ${reason}`);
      return match;
    }
  }

  private applyResult(
    match: NormalizedMatchDetail,
    result: CaptainLookupResult
  ): NormalizedMatchDetail {
    return {
      ...match,
      teamA: {
        ...match.teamA,
        captain: match.teamA.captain ?? result.teamACaptain,
      },
      teamB: {
        ...match.teamB,
        captain: match.teamB.captain ?? result.teamBCaptain,
      },
    };
  }

  private async lookupFromSportmonks(match: NormalizedMatchDetail): Promise<CaptainLookupResult> {
    const empty: CaptainLookupResult = {
      teamACaptain: null,
      teamBCaptain: null,
      sourceProvider: null,
      confidence: 0,
      matchedExternalId: null,
    };

    const baseDate = match.startedAt ? new Date(match.startedAt) : new Date();
    if (Number.isNaN(baseDate.getTime())) {
      return empty;
    }

    const fromDate = new Date(baseDate.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const toDate = new Date(baseDate.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const url = new URL(`${this.baseUrl}/fixtures`);
    url.searchParams.set('api_token', this.apiToken!);
    url.searchParams.set('filter[starts_between]', `${fromDate},${toDate}`);
    url.searchParams.set('include', 'localteam,visitorteam,league,venue,lineup');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let json: unknown;
    try {
      const response = await fetch(url.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Sportmonks enrichment failed with HTTP ${response.status}`);
      }
      json = await response.json();
    } finally {
      clearTimeout(timer);
    }

    const parsed = sportmonksFixturesEnvelopeSchema.safeParse(json);
    if (!parsed.success) {
      return empty;
    }

    const primaryCandidate = {
      provider: match.provider,
      externalId: match.externalId,
      teamA: match.teamA.name,
      teamB: match.teamB.name,
      tournament: match.tournament,
      format: match.format,
      venue: match.venue,
      startedAt: match.startedAt,
    };

    let bestMatch: {
      fixture: (typeof parsed.data.data)[number];
      confidence: number;
    } | null = null;

    for (const fixture of parsed.data.data) {
      const localName = fixture.localteam?.name ?? '';
      const visitorName = fixture.visitorteam?.name ?? '';
      const evalResult = evaluateCrossProviderMatch(primaryCandidate, {
        provider: 'sportmonks',
        externalId: String(fixture.id),
        teamA: localName,
        teamB: visitorName,
        tournament: fixture.league?.name ?? null,
        format: fixture.type ?? null,
        venue: [fixture.venue?.name, fixture.venue?.city].filter(Boolean).join(', ') || null,
        startedAt: fixture.starting_at ?? null,
      });

      if (evalResult.matched && (!bestMatch || evalResult.confidence > bestMatch.confidence)) {
        bestMatch = { fixture, confidence: evalResult.confidence };
      }
    }

    if (!bestMatch) {
      return empty;
    }

    const { fixture, confidence } = bestMatch;
    const localId = String(fixture.localteam?.id ?? '');
    const visitorId = String(fixture.visitorteam?.id ?? '');
    const localNameNorm = normalizeName(fixture.localteam?.name ?? '');
    const teamANorm = normalizeName(match.teamA.name);
    const teamBNorm = normalizeName(match.teamB.name);

    const findCaptainByTeamId = (teamId: string): NormalizedCaptain | null => {
      if (!teamId) return null;
      const entry = (fixture.lineup ?? []).find(
        (player) =>
          String(player.lineup?.team_id ?? '') === teamId && player.lineup?.captain === true
      );
      if (!entry || !entry.fullname) return null;
      return {
        id: String(entry.id),
        name: entry.fullname,
        imageUrl: entry.image_path ?? null,
        role: 'Captain',
      };
    };

    const localCaptain = findCaptainByTeamId(localId);
    const visitorCaptain = findCaptainByTeamId(visitorId);

    // Strictly map by verified team name so opposing captains can NEVER be swapped.
    if (localNameNorm === teamANorm) {
      return {
        teamACaptain: localCaptain,
        teamBCaptain: visitorCaptain,
        sourceProvider: 'sportmonks',
        confidence,
        matchedExternalId: String(fixture.id),
      };
    }

    if (localNameNorm === teamBNorm) {
      return {
        teamACaptain: visitorCaptain,
        teamBCaptain: localCaptain,
        sourceProvider: 'sportmonks',
        confidence,
        matchedExternalId: String(fixture.id),
      };
    }

    return empty;
  }
}
