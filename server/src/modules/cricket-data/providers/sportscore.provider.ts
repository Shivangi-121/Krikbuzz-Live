import { z } from 'zod';
import type {
  NormalizedBatterRow,
  NormalizedBowlerRow,
  NormalizedCommentary,
  NormalizedInningsScore,
  NormalizedLiveMatch,
  NormalizedMatchDetail,
  NormalizedMatchStatus,
  NormalizedPlayer,
  NormalizedScorecard,
  NormalizedScorecardInnings,
  ProviderFetchResult,
} from '../cricketData.types';
import type { CricketDataProvider } from './cricketProvider.interface';
import { ProviderRequestError } from './sportmonks.provider';

const PROVIDER_NAME = 'sportscore';

// ─── Zod schemas validating SportScore Public API v1 responses ───

const sportScoreInningsSchema = z
  .object({
    runs: z.number().nullable().optional(),
    wickets: z.number().nullable().optional(),
    overs: z.union([z.number(), z.string()]).nullable().optional(),
    super_over: z.boolean().nullable().optional(),
  })
  .passthrough();

const sportScoreMatchSummarySchema = z
  .object({
    id: z.string().nullable().optional(),
    slug: z.string().nullable().optional(),
    url: z.string().nullable().optional(),
    home: z.string(),
    away: z.string(),
    home_slug: z.string().nullable().optional(),
    away_slug: z.string().nullable().optional(),
    home_logo: z.string().nullable().optional(),
    away_logo: z.string().nullable().optional(),
    home_score_text: z.string().nullable().optional(),
    away_score_text: z.string().nullable().optional(),
    home_innings: z.array(sportScoreInningsSchema).optional(),
    away_innings: z.array(sportScoreInningsSchema).optional(),
    competition: z.string().nullable().optional(),
    venue: z.string().nullable().optional(),
    venue_city: z.string().nullable().optional(),
    status: z.string(),
    status_text: z.string().nullable().optional(),
    result_text: z.string().nullable().optional(),
    time: z.string().nullable().optional(),
  })
  .passthrough();

const sportScoreFixturesEnvelopeSchema = z.object({
  sport: z.string(),
  count: z.number(),
  matches: z.array(sportScoreMatchSummarySchema),
});

const sportScoreBatterSchema = z
  .object({
    name: z.string(),
    runs: z.number().nullable().optional(),
    balls: z.number().nullable().optional(),
    fours: z.number().nullable().optional(),
    sixes: z.number().nullable().optional(),
    sr: z.union([z.number(), z.string()]).nullable().optional(),
    out: z.boolean().nullable().optional(),
    dismissal: z.string().nullable().optional(),
  })
  .passthrough();

const sportScoreBowlerSchema = z
  .object({
    name: z.string(),
    overs: z.union([z.number(), z.string()]).nullable().optional(),
    maidens: z.number().nullable().optional(),
    runs: z.number().nullable().optional(),
    wickets: z.number().nullable().optional(),
    econ: z.union([z.number(), z.string()]).nullable().optional(),
  })
  .passthrough();

const sportScoreScorecardInningsSchema = z
  .object({
    inning: z.number(),
    batting_runs: z.number().nullable().optional(),
    batting_balls: z.number().nullable().optional(),
    extras: z.number().nullable().optional(),
    batting: z.array(sportScoreBatterSchema).optional(),
    bowling: z.array(sportScoreBowlerSchema).optional(),
  })
  .passthrough();

const sportScoreMatchDetailSchema = sportScoreMatchSummarySchema
  .extend({
    scorecard: z
      .object({
        innings: z.array(sportScoreScorecardInningsSchema).optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    incidents: z.array(z.unknown()).optional(),
  })
  .passthrough();

const sportScoreMatchDetailEnvelopeSchema = z.object({
  match: sportScoreMatchDetailSchema.nullable(),
});

type SportScoreMatchSummary = z.infer<typeof sportScoreMatchSummarySchema>;
type SportScoreMatchDetail = z.infer<typeof sportScoreMatchDetailSchema>;

// ─── Mapping Helpers ─────────────────────────────────────────

export function extractSportScoreSlug(match: SportScoreMatchSummary): string {
  if (match.slug && match.slug.trim().length > 0) {
    return match.slug.trim();
  }
  if (match.url) {
    const trimmed = match.url.replace(/\/+$/, '');
    const lastSegment = trimmed.split('/').pop();
    if (lastSegment && lastSegment.length > 0) {
      return lastSegment;
    }
  }
  if (match.id && match.id.trim().length > 0) {
    return match.id.trim();
  }
  return `${match.home}-vs-${match.away}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

export function mapSportScoreStatus(status: string): NormalizedMatchStatus {
  const lower = status.trim().toLowerCase();
  if (lower === 'live' || lower === 'interrupted') return 'LIVE';
  if (lower === 'finished') return 'COMPLETED';
  if (lower === 'abandoned' || lower === 'cancelled' || lower === 'postponed') {
    return 'ABANDONED';
  }
  return 'UPCOMING';
}

function makeTeamCode(name: string): string {
  return name
    .split(/\s+/)
    .map((word) => word[0] ?? '')
    .join('')
    .slice(0, 3)
    .toUpperCase();
}

function inferFormat(competition: string | null | undefined): string | null {
  if (!competition) return null;
  const upper = competition.toUpperCase();
  if (upper.includes('TEST')) return 'TEST';
  if (upper.includes('T20') || upper.includes('TWENTY20') || upper.includes('IPL') || upper.includes('BBL')) {
    return 'T20';
  }
  if (upper.includes('ODI') || upper.includes('ONE DAY') || upper.includes('LIST A')) {
    return 'ODI';
  }
  if (upper.includes('T10')) return 'T10';
  return null;
}

function computeRunRate(
  runs: number | null | undefined,
  oversRaw: number | string | null | undefined
): string | null {
  if (runs === null || runs === undefined || oversRaw === null || oversRaw === undefined) {
    return null;
  }
  const parts = String(oversRaw).split('.');
  const completedOvers = Number(parts[0]);
  const extraBalls = Number(parts[1] ?? '0');
  if (!Number.isFinite(completedOvers) || !Number.isFinite(extraBalls)) return null;
  const totalBalls = completedOvers * 6 + extraBalls;
  if (totalBalls <= 0) return null;
  return ((runs / totalBalls) * 6).toFixed(2);
}

export function mapSportScoreMatchToLive(
  match: SportScoreMatchSummary,
  syncedAtIso: string
): NormalizedLiveMatch {
  const externalId = extractSportScoreSlug(match);
  const teamA = {
    id: match.home_slug ?? `${externalId}-home`,
    name: match.home,
    code: makeTeamCode(match.home),
    logoUrl: match.home_logo && match.home_logo.trim().length > 0 ? match.home_logo : null,
  };
  const teamB = {
    id: match.away_slug ?? `${externalId}-away`,
    name: match.away,
    code: makeTeamCode(match.away),
    logoUrl: match.away_logo && match.away_logo.trim().length > 0 ? match.away_logo : null,
  };

  const innings: NormalizedInningsScore[] = [];
  const homeInns = match.home_innings ?? [];
  const awayInns = match.away_innings ?? [];
  const maxPairs = Math.max(homeInns.length, awayInns.length);

  let innCounter = 1;
  for (let i = 0; i < maxPairs; i++) {
    const h = homeInns[i];
    if (h) {
      const runs = h.runs ?? 0;
      const overs = h.overs !== null && h.overs !== undefined ? String(h.overs) : '0';
      innings.push({
        inningsNumber: innCounter++,
        teamId: teamA.id,
        teamName: teamA.name,
        teamCode: teamA.code,
        runs,
        wickets: h.wickets ?? 0,
        overs,
        runRate: computeRunRate(runs, h.overs),
      });
    }
    const a = awayInns[i];
    if (a && ((a.runs ?? 0) > 0 || (a.wickets ?? 0) > 0 || String(a.overs ?? '0') !== '0')) {
      const runs = a.runs ?? 0;
      const overs = a.overs !== null && a.overs !== undefined ? String(a.overs) : '0';
      innings.push({
        inningsNumber: innCounter++,
        teamId: teamB.id,
        teamName: teamB.name,
        teamCode: teamB.code,
        runs,
        wickets: a.wickets ?? 0,
        overs,
        runRate: computeRunRate(runs, a.overs),
      });
    }
  }

  const current = innings[innings.length - 1] ?? null;
  const venueParts = [match.venue, match.venue_city].filter(Boolean);

  return {
    provider: PROVIDER_NAME,
    externalId,
    title: `${teamA.name} vs ${teamB.name}`,
    teamA,
    teamB,
    tournament: match.competition ?? null,
    format: inferFormat(match.competition),
    venue: venueParts.length > 0 ? venueParts.join(', ') : null,
    status: mapSportScoreStatus(match.status),
    statusText:
      match.result_text && match.result_text.trim().length > 0
        ? match.result_text
        : match.status_text ?? null,
    currentInnings: current?.inningsNumber ?? 1,
    battingTeam: current?.teamName ?? null,
    bowlingTeam: current
      ? current.teamId === teamA.id
        ? teamB.name
        : teamA.name
      : null,
    score: current?.runs ?? null,
    wickets: current?.wickets ?? null,
    overs: current?.overs ?? null,
    runRate: current?.runRate ?? null,
    requiredRunRate: null,
    target: null,
    innings,
    startedAt: match.time ?? null,
    lastSyncedAt: syncedAtIso,
  };
}

export function mapSportScoreScorecard(
  detail: SportScoreMatchDetail,
  externalId: string,
  syncedAtIso: string
): NormalizedScorecard {
  const base = mapSportScoreMatchToLive(detail, syncedAtIso);
  const rawInnings = detail.scorecard?.innings ?? [];

  const innings: NormalizedScorecardInnings[] = rawInnings.map((inn) => {
    const meta = base.innings.find((item) => item.inningsNumber === inn.inning);
    const batting: NormalizedBatterRow[] = (inn.batting ?? []).map((b, idx) => ({
      playerId: `${externalId}-bat-${inn.inning}-${idx}`,
      playerName: b.name,
      runs: b.runs ?? 0,
      balls: b.balls ?? 0,
      fours: b.fours ?? 0,
      sixes: b.sixes ?? 0,
      strikeRate: b.sr !== null && b.sr !== undefined ? String(b.sr) : null,
      dismissal: b.dismissal ?? null,
      isActive: b.out === false,
    }));

    const bowling: NormalizedBowlerRow[] = (inn.bowling ?? []).map((bw, idx) => ({
      playerId: `${externalId}-bowl-${inn.inning}-${idx}`,
      playerName: bw.name,
      overs: bw.overs !== null && bw.overs !== undefined ? String(bw.overs) : '0',
      maidens: bw.maidens ?? 0,
      runs: bw.runs ?? 0,
      wickets: bw.wickets ?? 0,
      economy: bw.econ !== null && bw.econ !== undefined ? String(bw.econ) : null,
    }));

    return {
      inningsNumber: inn.inning,
      battingTeam: meta?.teamName ?? `Innings ${inn.inning}`,
      runs: inn.batting_runs ?? meta?.runs ?? 0,
      wickets: meta?.wickets ?? 0,
      overs: meta?.overs ?? '0',
      batting,
      bowling,
    };
  });

  return {
    provider: PROVIDER_NAME,
    externalId,
    innings,
    lastSyncedAt: syncedAtIso,
  };
}

// ─── Provider Implementation ─────────────────────────────────

export interface SportScoreProviderOptions {
  baseUrl: string;
  apiKey?: string;
  timeoutMs: number;
  maxRetries?: number;
  baseBackoffMs?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * SportScore Public API v1 adapter.
 *
 * - Works anonymously (~10,000 req/24h/IP) or with optional `X-Api-Key` header (6,000 req/min).
 * - Requires a visible "Powered by SportScore" attribution link on pages displaying the data.
 * - Ball-by-ball text commentary is not provided by SportScore's documented OpenAPI spec.
 */
export class SportScoreProvider implements CricketDataProvider {
  public readonly name = PROVIDER_NAME;
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;

  constructor(options: SportScoreProviderOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey?.trim() || undefined;
    this.timeoutMs = options.timeoutMs;
    this.maxRetries = options.maxRetries ?? 2;
    this.baseBackoffMs = options.baseBackoffMs ?? 500;
  }

  public isConfigured(): boolean {
    // Public API supports anonymous requests with no API key required.
    return true;
  }

  private async requestJson(path: string, params: Record<string, string>): Promise<unknown> {
    const url = new URL(`${this.baseUrl}/${path.replace(/^\/+/, '')}`);
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }

    let lastError: unknown = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (this.apiKey) {
          headers['X-Api-Key'] = this.apiKey;
        }

        const response = await fetch(url.toString(), {
          method: 'GET',
          headers,
          signal: controller.signal,
        });

        if (response.status === 429) {
          if (attempt < this.maxRetries) {
            await sleep(this.baseBackoffMs * 2 ** attempt);
            continue;
          }
          throw new ProviderRequestError('SportScore rate limit exceeded', 429, true);
        }

        if (response.status >= 500) {
          if (attempt < this.maxRetries) {
            await sleep(this.baseBackoffMs * 2 ** attempt);
            continue;
          }
          throw new ProviderRequestError(
            `SportScore returned server error (${response.status})`,
            response.status
          );
        }

        if (response.status === 404) {
          return null;
        }

        if (!response.ok) {
          throw new ProviderRequestError(
            `SportScore request failed (${response.status})`,
            response.status
          );
        }

        return await response.json();
      } catch (error) {
        if (error instanceof ProviderRequestError) throw error;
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
        ? 'SportScore request timed out'
        : 'Unable to reach SportScore API';
    throw new ProviderRequestError(message, null);
  }

  private async fetchRawMatchDetail(externalId: string): Promise<SportScoreMatchDetail | null> {
    const queryParam: Record<string, string> = externalId.includes('-')
      ? { sport: 'cricket', slug: externalId }
      : { sport: 'cricket', id: externalId };

    const raw = await this.requestJson('/api/v1/match/', queryParam);
    if (raw === null) return null;

    const parsed = sportScoreMatchDetailEnvelopeSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ProviderRequestError('Invalid match detail format from SportScore');
    }
    return parsed.data.match;
  }

  public async fetchLiveMatches(): Promise<ProviderFetchResult<NormalizedLiveMatch[]>> {
    const syncedAt = new Date().toISOString();
    const raw = await this.requestJson('/api/v1/fixtures/', {
      sport: 'cricket',
      status: 'live',
      limit: '50',
    });

    const parsed = sportScoreFixturesEnvelopeSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ProviderRequestError('Invalid live matches format from SportScore');
    }

    const liveMatches = parsed.data.matches
      .map((match) => mapSportScoreMatchToLive(match, syncedAt))
      .filter((match) => match.status === 'LIVE');

    return { data: liveMatches, rateLimitRemaining: null };
  }

  public async fetchMatchDetails(
    externalId: string
  ): Promise<ProviderFetchResult<NormalizedMatchDetail | null>> {
    const syncedAt = new Date().toISOString();
    const detail = await this.fetchRawMatchDetail(externalId);
    if (!detail) {
      return { data: null, rateLimitRemaining: null };
    }

    return {
      data: {
        ...mapSportScoreMatchToLive(detail, syncedAt),
        externalId,
        players: [],
      },
      rateLimitRemaining: null,
    };
  }

  public async fetchScorecard(
    externalId: string
  ): Promise<ProviderFetchResult<NormalizedScorecard | null>> {
    const syncedAt = new Date().toISOString();
    const detail = await this.fetchRawMatchDetail(externalId);
    if (!detail) {
      return { data: null, rateLimitRemaining: null };
    }

    return {
      data: mapSportScoreScorecard(detail, externalId, syncedAt),
      rateLimitRemaining: null,
    };
  }

  public async fetchCommentary(
    externalId: string
  ): Promise<ProviderFetchResult<NormalizedCommentary | null>> {
    const syncedAt = new Date().toISOString();
    // SportScore Public API OpenAPI spec does not provide ball-by-ball text commentary.
    return {
      data: {
        provider: PROVIDER_NAME,
        externalId,
        available: false,
        message: 'Ball-by-ball commentary is currently unavailable.',
        events: [],
        lastSyncedAt: syncedAt,
      },
      rateLimitRemaining: null,
    };
  }

  public async fetchTeamsAndPlayers(
    _externalId: string
  ): Promise<ProviderFetchResult<NormalizedPlayer[]>> {
    return { data: [], rateLimitRemaining: null };
  }
}
