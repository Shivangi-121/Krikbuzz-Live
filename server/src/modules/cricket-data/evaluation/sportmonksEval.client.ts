import { z } from 'zod';
import {
  evaluateCrossProviderMatch,
  type MatchCandidate,
} from '../commentary/matchMatcher';

const SPORTMONKS_BASE_URL = 'https://cricket.sportmonks.com/api/v2.0';
const OFFICIAL_PLAYER_IMAGE_HOST = 'cdn.sportmonks.com';

const evalLineupPlayerSchema = z
  .object({
    id: z.number(),
    fullname: z.string().nullable().optional(),
    image_path: z.string().nullable().optional(),
    lineup: z
      .object({
        team_id: z.number().nullable().optional(),
        captain: z.boolean().nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();

const evalFixtureSchema = z
  .object({
    id: z.number(),
    type: z.string().nullable().optional(),
    status: z.string().nullable().optional(),
    starting_at: z.string().nullable().optional(),
    localteam: z.object({ id: z.number(), name: z.string() }).passthrough().nullable().optional(),
    visitorteam: z.object({ id: z.number(), name: z.string() }).passthrough().nullable().optional(),
    league: z.object({ name: z.string() }).passthrough().nullable().optional(),
    venue: z
      .object({ name: z.string(), city: z.string().nullable().optional() })
      .passthrough()
      .nullable()
      .optional(),
    lineup: z.array(evalLineupPlayerSchema).optional(),
  })
  .passthrough();

const evalFixturesEnvelopeSchema = z.object({
  data: z.array(evalFixtureSchema),
});

export type EvalFixture = z.infer<typeof evalFixtureSchema>;

export interface EvalCaptainEntry {
  playerId: number;
  fullName: string;
  teamId: number;
  teamName: string;
  isCaptain: boolean;
  imageUrl: string | null;
  imageVerifiedForPlayer: boolean;
  imageReason: string;
}

export interface TargetMatchReport {
  targetTitle: string;
  matched: boolean;
  confidence: number;
  sportmonksFixtureId: number | null;
  status: string | null;
  league: string | null;
  format: string | null;
  lineupCount: number;
  captains: EvalCaptainEntry[];
  notes: string[];
}

/**
 * Verifies that a Sportmonks player portrait URL actually belongs to the identified player:
 * - HTTPS only
 * - Official Sportmonks CDN host (`cdn.sportmonks.com`)
 * - Path matches `/images/cricket/players/<bucket>/<playerId>.<ext>`
 *
 * Rejects arbitrary external URLs or URLs belonging to a different player ID.
 */
export function verifySportmonksPlayerImage(
  imageUrl: string | null | undefined,
  playerId: number
): { valid: boolean; reason: string } {
  if (!imageUrl || !imageUrl.trim()) {
    return { valid: false, reason: 'missing_image_path' };
  }

  let parsed: URL;
  try {
    parsed = new URL(imageUrl.trim());
  } catch {
    return { valid: false, reason: 'invalid_url' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'non_https_url' };
  }

  if (parsed.hostname.toLowerCase() !== OFFICIAL_PLAYER_IMAGE_HOST) {
    return { valid: false, reason: 'untrusted_host' };
  }

  const playerPathRegex = new RegExp(
    `^/images/cricket/players/\\d+/${playerId}\\.(png|jpe?g|webp)$`,
    'i'
  );
  if (!playerPathRegex.test(parsed.pathname)) {
    return { valid: false, reason: 'player_id_path_mismatch' };
  }

  return { valid: true, reason: 'verified_sportmonks_player_id_path' };
}

/**
 * Parses captains from a Sportmonks fixture lineup, strictly matching `team_id`
 * to localteam/visitorteam IDs.
 */
export function extractCaptainsFromFixture(fixture: EvalFixture): EvalCaptainEntry[] {
  const teamNames = new Map<number, string>();
  if (fixture.localteam) teamNames.set(fixture.localteam.id, fixture.localteam.name);
  if (fixture.visitorteam) teamNames.set(fixture.visitorteam.id, fixture.visitorteam.name);

  const captains: EvalCaptainEntry[] = [];

  for (const player of fixture.lineup ?? []) {
    if (player.lineup?.captain !== true) continue;
    const teamId = player.lineup.team_id ?? -1;
    const teamName = teamNames.get(teamId);
    if (!teamName || !player.fullname) continue;

    const imageCheck = verifySportmonksPlayerImage(player.image_path, player.id);
    captains.push({
      playerId: player.id,
      fullName: player.fullname,
      teamId,
      teamName,
      isCaptain: true,
      imageUrl: imageCheck.valid ? (player.image_path ?? null) : null,
      imageVerifiedForPlayer: imageCheck.valid,
      imageReason: imageCheck.reason,
    });
  }

  return captains;
}

/**
 * Matches a target match candidate strictly using `evaluateCrossProviderMatch`
 * (never matches on team names alone).
 */
export function findBestSportmonksFixture(
  target: MatchCandidate,
  fixtures: EvalFixture[]
): { fixture: EvalFixture | null; confidence: number } {
  let bestFixture: EvalFixture | null = null;
  let bestConfidence = 0;

  for (const fixture of fixtures) {
    const evalResult = evaluateCrossProviderMatch(target, {
      provider: 'sportmonks',
      externalId: String(fixture.id),
      teamA: fixture.localteam?.name ?? '',
      teamB: fixture.visitorteam?.name ?? '',
      tournament: fixture.league?.name ?? null,
      format: fixture.type ?? null,
      venue: [fixture.venue?.name, fixture.venue?.city].filter(Boolean).join(', ') || null,
      startedAt: fixture.starting_at ?? null,
    });

    if (evalResult.matched && evalResult.confidence > bestConfidence) {
      bestFixture = fixture;
      bestConfidence = evalResult.confidence;
    }
  }

  return { fixture: bestFixture, confidence: bestConfidence };
}

/**
 * Read-only Sportmonks evaluation client reading strictly from `process.env.SPORTMONKS_API_TOKEN`.
 * Never logs, exposes, or returns the API token.
 */
export class SportmonksEvalClient {
  private readonly token: string | undefined;
  public requestCount = 0;
  public lastRateLimitRemaining: number | null = null;

  constructor(token: string | undefined = process.env.SPORTMONKS_API_TOKEN) {
    this.token = token?.trim() || undefined;
  }

  public isConfigured(): boolean {
    return Boolean(this.token);
  }

  public async fetchFixturesBetween(fromDate: string, toDate: string): Promise<EvalFixture[]> {
    if (!this.token) {
      throw new Error('SPORTMONKS_API_TOKEN is not set');
    }

    const url = new URL(`${SPORTMONKS_BASE_URL}/fixtures`);
    url.searchParams.set('api_token', this.token);
    url.searchParams.set('filter[starts_between]', `${fromDate},${toDate}`);
    url.searchParams.set('include', 'localteam,visitorteam,league,venue,lineup');

    this.requestCount += 1;
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });

    const rl = response.headers.get('x-ratelimit-remaining');
    if (rl && Number.isFinite(Number(rl))) {
      this.lastRateLimitRemaining = Number(rl);
    }

    if (!response.ok) {
      throw new Error(`Sportmonks API returned HTTP ${response.status}`);
    }

    const json: unknown = await response.json();
    const parsed = evalFixturesEnvelopeSchema.safeParse(json);
    if (!parsed.success) {
      throw new Error('Unexpected Sportmonks fixtures payload shape');
    }

    return parsed.data.data;
  }
}
