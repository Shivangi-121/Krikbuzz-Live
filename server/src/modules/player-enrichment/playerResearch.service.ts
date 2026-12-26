import { z } from 'zod';
import type { NormalizedMatchDetail } from '../cricket-data/cricketData.types';
import {
  InMemoryEnrichmentCacheStore,
  type EnrichmentCacheStore,
} from './enrichmentCache.store';
import { isRateLimitError, parseRetryAfterMs, RateLimitExceededError } from './playerEnrichment.errors';
import type {
  EnrichedTeamCaptain,
  GroundingCitation,
  MatchPlayerEnrichmentDTO,
  ResearchedCaptainPayload,
} from './playerEnrichment.types';
import { validatePlayerImageUrl } from './playerImage.service';
import { verifyCaptainResearch } from './playerVerification.service';
import type { WebResearchClient } from './researchClient.interface';

const researchedJsonSchema = z.object({
  fullName: z.string().nullable().optional(),
  designation: z
    .enum(['PERMANENT', 'MATCH_SPECIFIC', 'STAND_IN', 'UNKNOWN'])
    .default('UNKNOWN'),
  playingRole: z.string().nullable().optional(),
  battingStyle: z.string().nullable().optional(),
  bowlingStyle: z.string().nullable().optional(),
  profileSummary: z.string().nullable().optional(),
  profileSourceUrl: z.string().nullable().optional(),
  imageUrl: z.string().nullable().optional(),
  imageSourceUrl: z.string().nullable().optional(),
  evidenceSummary: z.string().nullable().optional(),
});

export interface PlayerResearchServiceOptions {
  researchClient: WebResearchClient;
  cacheTtlMs: number;
  cacheStore?: EnrichmentCacheStore;
  /** Delay between consecutive web-search calls in milliseconds. */
  requestDelayMs?: number;
  /** Base exponential backoff cooldown applied on HTTP 429. */
  cooldownBaseMs?: number;
  verifyRemoteImages?: boolean;
  /** Optional clock override for deterministic tests. */
  nowFn?: () => number;
}

export interface ResearchQueueStatus {
  cooldownUntil: string | null;
  inCooldown: boolean;
  consecutiveRateLimits: number;
  isProcessing: boolean;
}

const MAX_COOLDOWN_MS = 60 * 60 * 1000; // 1 hour cap

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeStablePlayerId(teamId: string, fullName: string): string {
  const slug = fullName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `research:${teamId}:${slug}`;
}

function extractJsonBlock(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('No JSON object found in research output');
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

function buildResearchPrompt(
  teamName: string,
  opponentName: string,
  tournament: string | null,
  format: string | null,
  startedAt: string | null
): string {
  const contextLines = [
    `Team: ${teamName}`,
    `Opponent: ${opponentName}`,
    tournament ? `Tournament/Series: ${tournament}` : null,
    format ? `Format: ${format}` : null,
    startedAt ? `Match Start Date: ${startedAt.slice(0, 10)}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  return [
    'Use web search to identify the CURRENT captain for the following specific cricket match.',
    contextLines,
    '',
    'Rules:',
    '- Distinguish PERMANENT captain vs MATCH_SPECIFIC vs STAND_IN captain.',
    '- For women\'s teams, ONLY return the women\'s team captain (never a men\'s player).',
    '- Prefer official cricket boards (cricket.com.au, ecb.co.uk, bcci.tv, cricket.co.za, nzc.nz, icc-cricket.com) and ESPNcricinfo.',
    '- ONLY set imageUrl if you find a direct HTTPS image URL (not an HTML webpage or Google thumbnail). Otherwise set imageUrl to null.',
    '- If uncertain, set fullName to null and designation to "UNKNOWN".',
    '',
    'Respond with ONLY a JSON object with keys:',
    'fullName, designation ("PERMANENT"|"MATCH_SPECIFIC"|"STAND_IN"|"UNKNOWN"), playingRole, battingStyle, bowlingStyle, profileSummary, profileSourceUrl, imageUrl, imageSourceUrl, evidenceSummary.',
  ].join('\n');
}

/**
 * Quota-efficient, sequential, persistently cached captain enrichment service.
 *
 * Guarantees:
 * - Processes ONE match and ONE team at a time through a sequential FIFO queue.
 * - Sleeps `requestDelayMs` between consecutive research calls.
 * - Never re-researches already `VERIFIED` captain records (even on page loads).
 * - Never replaces a `VERIFIED` captain record with `UNVERIFIED`/`UNAVAILABLE`/error output.
 * - On HTTP 429: activates global exponential backoff cooldown (respecting retry-after)
 *   and immediately STOPS processing further queued research items.
 */
export class PlayerResearchService {
  private readonly researchClient: WebResearchClient;
  private readonly cacheTtlMs: number;
  private readonly cacheStore: EnrichmentCacheStore;
  private readonly requestDelayMs: number;
  private readonly cooldownBaseMs: number;
  private readonly verifyRemoteImages: boolean;
  private readonly nowFn: () => number;

  // Global sequential queue chain & cooldown state
  private queueTail: Promise<void> = Promise.resolve();
  private activeCount = 0;
  private cooldownUntilMs = 0;
  private consecutiveRateLimits = 0;
  private lastResearchCompletedAtMs = 0;
  private readonly inFlight = new Map<string, Promise<MatchPlayerEnrichmentDTO>>();

  constructor(options: PlayerResearchServiceOptions) {
    this.researchClient = options.researchClient;
    this.cacheTtlMs = options.cacheTtlMs;
    this.cacheStore = options.cacheStore ?? new InMemoryEnrichmentCacheStore();
    this.requestDelayMs = options.requestDelayMs ?? 4000;
    this.cooldownBaseMs = options.cooldownBaseMs ?? 60_000;
    this.verifyRemoteImages = options.verifyRemoteImages ?? true;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  public getQueueStatus(): ResearchQueueStatus {
    const now = this.nowFn();
    return {
      cooldownUntil: this.cooldownUntilMs > now ? new Date(this.cooldownUntilMs).toISOString() : null,
      inCooldown: this.cooldownUntilMs > now,
      consecutiveRateLimits: this.consecutiveRateLimits,
      isProcessing: this.activeCount > 0,
    };
  }

  private activateCooldown(error: unknown): void {
    this.consecutiveRateLimits += 1;
    const msg = error instanceof Error ? error.message : String(error);
    const parsedRetry =
      error instanceof RateLimitExceededError
        ? error.retryAfterMs
        : parseRetryAfterMs(null, msg);

    const expBackoff = Math.min(
      this.cooldownBaseMs * 2 ** (this.consecutiveRateLimits - 1),
      MAX_COOLDOWN_MS
    );
    const duration = Math.max(expBackoff, parsedRetry ?? 0);
    this.cooldownUntilMs = this.nowFn() + duration;

    console.warn(
      `[PlayerEnrichment] Rate limit hit (#${this.consecutiveRateLimits}). Global cooldown for ${Math.round(
        duration / 1000
      )}s (until ${new Date(this.cooldownUntilMs).toISOString()}).`
    );
  }

  private async waitBetweenRequests(): Promise<void> {
    if (this.requestDelayMs <= 0 || this.lastResearchCompletedAtMs === 0) return;
    const elapsed = this.nowFn() - this.lastResearchCompletedAtMs;
    if (elapsed < this.requestDelayMs) {
      await sleep(this.requestDelayMs - elapsed);
    }
  }

  /**
   * Enqueues match captain enrichment onto the global sequential queue.
   * Returns cached records immediately without queueing an LLM call when fresh or VERIFIED.
   */
  public async enrichTeamCaptains(
    match: NormalizedMatchDetail,
    options: { forceRefresh?: boolean } = {}
  ): Promise<MatchPlayerEnrichmentDTO> {
    const nowMs = this.nowFn();
    const teams = [match.teamA, match.teamB];

    // Check persistent cache first before touching the queue or LLM.
    const existingRecords = await Promise.all(
      teams.map((t) => this.cacheStore.get(match.externalId, t.id))
    );

    const needsResearch = teams.map((_t, idx) => {
      const rec = existingRecords[idx];
      if (!rec) return true;
      // Never re-research an already VERIFIED record unless admin explicitly forces refresh.
      if (!options.forceRefresh && rec.data.verificationStatus === 'VERIFIED') return false;
      if (options.forceRefresh) return true;
      return rec.expiresAt.getTime() <= nowMs;
    });

    const anyNeedsResearch = needsResearch.some(Boolean);
    if (!anyNeedsResearch) {
      const latestVerified = existingRecords.reduce(
        (max, r) => (r && r.researchedAt.getTime() > max ? r.researchedAt.getTime() : max),
        nowMs
      );
      const minExpires = existingRecords.reduce(
        (min, r) => (r && r.expiresAt.getTime() < min ? r.expiresAt.getTime() : min),
        nowMs + this.cacheTtlMs
      );

      return {
        matchId: match.externalId,
        title: match.title,
        provider: this.researchClient.name,
        model: this.researchClient.model,
        searchGroundingUsed: existingRecords.some((r) => Boolean(r?.data.sources.length)),
        teams: existingRecords.map((r, i) =>
          r
            ? r.data
            : {
                teamId: teams[i].id,
                teamName: teams[i].name,
                captain: null,
                verificationStatus: 'UNAVAILABLE',
                confidenceReasons: ['missing_record'],
                sources: [],
                lastVerifiedAt: new Date(nowMs).toISOString(),
              }
        ),
        cached: true,
        expiresAt: new Date(minExpires).toISOString(),
        lastVerifiedAt: new Date(latestVerified).toISOString(),
      };
    }

    // Deduplicate concurrent requests for the same matchId.
    const existingFlight = this.inFlight.get(match.externalId);
    if (existingFlight) {
      return existingFlight;
    }

    // Chain strictly onto the global sequential queue (never parallel!).
    const taskPromise = new Promise<MatchPlayerEnrichmentDTO>((resolve, reject) => {
      this.queueTail = this.queueTail.then(async () => {
        this.activeCount += 1;
        try {
          const result = await this.processMatchSequentially(match, options.forceRefresh === true);
          resolve(result);
        } catch (err) {
          reject(err);
        } finally {
          this.activeCount -= 1;
        }
      });
    }).finally(() => {
      this.inFlight.delete(match.externalId);
    });

    this.inFlight.set(match.externalId, taskPromise);
    return taskPromise;
  }

  private async processMatchSequentially(
    match: NormalizedMatchDetail,
    forceRefresh: boolean
  ): Promise<MatchPlayerEnrichmentDTO> {
    const nowMs = this.nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAtDate = new Date(nowMs + this.cacheTtlMs);
    const teams: Array<{ id: string; name: string; opponent: string }> = [
      { id: match.teamA.id, name: match.teamA.name, opponent: match.teamB.name },
      { id: match.teamB.id, name: match.teamB.name, opponent: match.teamA.name },
    ];

    const results: EnrichedTeamCaptain[] = [];
    let anyResearchCalled = false;

    for (const team of teams) {
      const existing = await this.cacheStore.get(match.externalId, team.id);
      const isVerified = existing?.data.verificationStatus === 'VERIFIED';
      const isFresh = existing ? existing.expiresAt.getTime() > this.nowFn() : false;

      // Skip already verified (unless forced) or still-fresh records.
      if (existing && ((!forceRefresh && isVerified) || (!forceRefresh && isFresh))) {
        results.push(existing.data);
        continue;
      }

      // Unconfigured provider: preserve existing verified data if present.
      if (!this.researchClient.isConfigured()) {
        results.push(
          existing?.data ?? {
            teamId: team.id,
            teamName: team.name,
            captain: null,
            verificationStatus: 'UNAVAILABLE',
            confidenceReasons: [`${this.researchClient.name}_not_configured`],
            sources: [],
            lastVerifiedAt: nowIso,
          }
        );
        continue;
      }

      // Global cooldown check: STOP immediately instead of retrying!
      if (this.cooldownUntilMs > this.nowFn()) {
        results.push(
          existing?.data ?? {
            teamId: team.id,
            teamName: team.name,
            captain: null,
            verificationStatus: 'UNAVAILABLE',
            confidenceReasons: [
              'global_cooldown_active',
              `cooldown_until_${new Date(this.cooldownUntilMs).toISOString()}`,
            ],
            sources: [],
            lastVerifiedAt: nowIso,
          }
        );
        continue;
      }

      await this.waitBetweenRequests();
      anyResearchCalled = true;

      const { teamResult, hitRateLimit } = await this.researchSingleTeam(
        team.id,
        team.name,
        team.opponent,
        match,
        nowIso
      );
      this.lastResearchCompletedAtMs = this.nowFn();

      // CRITICAL: Never replace an existing VERIFIED captain with UNVERIFIED/UNAVAILABLE/error output.
      const shouldPreserveExisting =
        existing &&
        existing.data.verificationStatus === 'VERIFIED' &&
        teamResult.verificationStatus !== 'VERIFIED';

      const finalResult = shouldPreserveExisting ? existing.data : teamResult;

      if (!shouldPreserveExisting) {
        await this.cacheStore.upsert({
          matchId: match.externalId,
          teamId: team.id,
          teamName: team.name,
          data: finalResult,
          provider: this.researchClient.name,
          model: this.researchClient.model,
          researchedAt: new Date(this.nowFn()),
          expiresAt: expiresAtDate,
        });
      }

      results.push(finalResult);

      // On HTTP 429: STOP processing the rest of the queue immediately!
      if (hitRateLimit) {
        for (const remainingTeam of teams.slice(results.length)) {
          const prev = await this.cacheStore.get(match.externalId, remainingTeam.id);
          results.push(
            prev?.data ?? {
              teamId: remainingTeam.id,
              teamName: remainingTeam.name,
              captain: null,
              verificationStatus: 'UNAVAILABLE',
              confidenceReasons: ['queue_stopped_rate_limit'],
              sources: [],
              lastVerifiedAt: nowIso,
            }
          );
        }
        break;
      }
    }

    return {
      matchId: match.externalId,
      title: match.title,
      provider: this.researchClient.name,
      model: this.researchClient.isConfigured() ? this.researchClient.model : null,
      searchGroundingUsed: anyResearchCalled,
      teams: results,
      cached: !anyResearchCalled,
      expiresAt: expiresAtDate.toISOString(),
      lastVerifiedAt: nowIso,
    };
  }

  private async researchSingleTeam(
    teamId: string,
    teamName: string,
    opponentName: string,
    match: NormalizedMatchDetail,
    verifiedAtIso: string
  ): Promise<{ teamResult: EnrichedTeamCaptain; hitRateLimit: boolean }> {
    try {
      const prompt = buildResearchPrompt(
        teamName,
        opponentName,
        match.tournament,
        match.format,
        match.startedAt
      );

      const grounded = await this.researchClient.runGroundedResearch(prompt);
      // Successful request resets exponential backoff counter.
      this.consecutiveRateLimits = 0;

      const rawJson = extractJsonBlock(grounded.text);
      const parsed = researchedJsonSchema.safeParse(rawJson);

      if (!parsed.success) {
        return {
          hitRateLimit: false,
          teamResult: {
            teamId,
            teamName,
            captain: null,
            verificationStatus: 'UNAVAILABLE',
            confidenceReasons: ['invalid_research_json'],
            sources: grounded.citations,
            lastVerifiedAt: verifiedAtIso,
          },
        };
      }

      const data = parsed.data;
      const mergedSources: GroundingCitation[] = [...grounded.citations];
      if (data.profileSourceUrl && !mergedSources.some((s) => s.url === data.profileSourceUrl)) {
        mergedSources.push({ title: 'Profile Source', url: data.profileSourceUrl });
      }

      const payload: ResearchedCaptainPayload = {
        fullName: data.fullName ?? null,
        designation: data.designation,
        playingRole: data.playingRole ?? null,
        battingStyle: data.battingStyle ?? null,
        bowlingStyle: data.bowlingStyle ?? null,
        profileSummary: data.profileSummary ?? null,
        profileSourceUrl: data.profileSourceUrl ?? null,
        imageUrl: data.imageUrl ?? null,
        imageSourceUrl: data.imageSourceUrl ?? null,
        evidenceSummary: data.evidenceSummary ?? null,
        sources: mergedSources,
      };

      const imageCheck = await validatePlayerImageUrl(payload.imageUrl, {
        verifyRemote: this.verifyRemoteImages,
      });

      const verification = verifyCaptainResearch(payload, imageCheck.imageUrl);

      if (verification.status === 'UNAVAILABLE' || !payload.fullName) {
        return {
          hitRateLimit: false,
          teamResult: {
            teamId,
            teamName,
            captain: null,
            verificationStatus: 'UNAVAILABLE',
            confidenceReasons: verification.reasons,
            sources: verification.reliableSources,
            lastVerifiedAt: verifiedAtIso,
          },
        };
      }

      return {
        hitRateLimit: false,
        teamResult: {
          teamId,
          teamName,
          captain: {
            playerId: makeStablePlayerId(teamId, payload.fullName),
            name: payload.fullName,
            designation: payload.designation,
            playingRole: payload.playingRole,
            battingStyle: data.battingStyle ?? null,
            bowlingStyle: data.bowlingStyle ?? null,
            profileSummary: payload.profileSummary,
            imageUrl: imageCheck.imageUrl,
            imageSourceUrl: imageCheck.imageUrl ? payload.imageSourceUrl : null,
          },
          verificationStatus: verification.status,
          confidenceReasons: [...verification.reasons, `image_${imageCheck.reason}`],
          sources: verification.reliableSources,
          lastVerifiedAt: verifiedAtIso,
        },
      };
    } catch (error) {
      if (isRateLimitError(error)) {
        this.activateCooldown(error);
        return {
          hitRateLimit: true,
          teamResult: {
            teamId,
            teamName,
            captain: null,
            verificationStatus: 'UNAVAILABLE',
            confidenceReasons: ['rate_limit_exceeded'],
            sources: [],
            lastVerifiedAt: verifiedAtIso,
          },
        };
      }

      const reason = error instanceof Error ? error.message : String(error);
      console.warn(`[PlayerEnrichment] Failed for ${teamName} (${match.externalId}): ${reason}`);
      return {
        hitRateLimit: false,
        teamResult: {
          teamId,
          teamName,
          captain: null,
          verificationStatus: 'UNAVAILABLE',
          confidenceReasons: ['research_error'],
          sources: [],
          lastVerifiedAt: verifiedAtIso,
        },
      };
    }
  }
}
