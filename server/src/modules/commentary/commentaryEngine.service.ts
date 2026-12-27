import type { FencingContext } from '../../utils/fencing';
import type { CommentaryRepository } from './commentary.repository';
import type {
  CommentaryEngineStatus,
  CommentaryGenerationClient,
  CommentaryLanguage,
  CommentaryPolicy,
  NormalizedDeliveryEvent,
  PersistedAICommentaryRecord,
} from './commentary.types';
import {
  buildCommentaryEventKey,
  classifyCommentaryEvent,
  isEventEligibleForCommentary,
  normalizeDeliveryEvent,
} from './commentaryEvent.service';
import { CommentaryQueueService } from './commentaryQueue.service';
import { validateGeneratedCommentary } from './commentaryValidator';
import { GeminiApiError } from './geminiCommentary.client';

export interface CommentaryEngineConfig {
  client: CommentaryGenerationClient;
  repository: CommentaryRepository;
  enabled: boolean;
  language: CommentaryLanguage;
  policy: CommentaryPolicy;
  demoEnabled: boolean;
  maxConcurrency: number;
  maxQueueSize: number;
  maxPerMatch: number;
  /** Optional leadership guard for distributed deployments. */
  canProcess?: () => boolean;
  /** Optional fencing context for authoritative PostgreSQL writes. */
  getFencingContext?: () => FencingContext | null;
  /** Callback invoked ONLY after a commentary record is newly persisted. */
  onCommentaryPersisted?: (record: PersistedAICommentaryRecord) => void;
}

function buildSystemInstruction(language: CommentaryLanguage): string {
  const languageRule =
    language === 'hindi'
      ? 'Write natural, energetic Hindi cricket commentary in Devanagari script.'
      : language === 'hinglish'
        ? 'Write energetic Indian cricket broadcast commentary naturally blending Hindi and English (Hinglish).'
        : 'Write crisp, engaging professional English cricket broadcast commentary.';

  return [
    'You are the Krikbuzz Live AI Cricket Commentator.',
    languageRule,
    'STRICT GROUNDING RULES:',
    '- Describe ONLY the verified delivery facts provided below.',
    '- Use batter and bowler names ONLY if explicitly supplied; never guess or invent player names.',
    '- Never invent shot types, speeds, fielding positions, crowd reactions as facts, or dismissals not listed.',
    '- Output ONE concise commentary line (max 24 words). No markdown, no quotes, no prefixes.',
  ].join('\n');
}

function buildEventPrompt(event: NormalizedDeliveryEvent): string {
  const eventType = classifyCommentaryEvent(event);
  const lines = [
    `Innings: ${event.inningsNumber} | Over: ${event.overNumber}.${event.ballNumber}`,
    `Batting team: ${event.battingTeam} | Bowling team: ${event.bowlingTeam}`,
    `Event type: ${eventType}`,
    `Runs: ${event.totalRuns} (bat: ${event.batsmanRuns}, extra: ${event.extraRuns}${
      event.extraType ? ` ${event.extraType}` : ''
    })`,
    `Legal delivery: ${event.isLegal ? 'yes' : 'no'}`,
  ];
  if (event.batter) lines.push(`Batter: ${event.batter}`);
  if (event.bowler) lines.push(`Bowler: ${event.bowler}`);
  if (event.isWicket) {
    lines.push(`Wicket: YES${event.wicketType ? ` (${event.wicketType})` : ''}`);
  }
  if (event.isEndOfOver) lines.push('Milestone: End of over.');
  return lines.join('\n');
}

/**
 * Provider-agnostic AI live commentary orchestrator backed by Gemini.
 *
 * - Strictly separated from Ask the Match (which uses Groq).
 * - Deduplicates by stable event key and persists idempotently.
 * - Never blocks score persistence or WebSocket score broadcasts.
 * - Stops scheduling immediately on HTTP 429 cooldown (no retry loops).
 * - Keeps demo AI commentary disabled by default.
 */
export class CommentaryEngineService {
  private readonly client: CommentaryGenerationClient;
  private readonly repository: CommentaryRepository;
  private readonly queue: CommentaryQueueService;
  private readonly enabled: boolean;
  private readonly language: CommentaryLanguage;
  private readonly policy: CommentaryPolicy;
  private readonly demoEnabled: boolean;
  private readonly maxConcurrency: number;
  private readonly maxQueueSize: number;
  private readonly maxPerMatch: number;
  private readonly canProcess: (() => boolean) | undefined;
  private readonly getFencingContext: (() => FencingContext | null) | undefined;
  private readonly onCommentaryPersisted: ((record: PersistedAICommentaryRecord) => void) | undefined;

  private cooldownUntilMs = 0;
  private generatedCount = 0;
  private skippedCount = 0;
  private rejectedCount = 0;
  private lastRejectionReason: string | null = null;
  private failedCount = 0;

  constructor(config: CommentaryEngineConfig) {
    this.client = config.client;
    this.repository = config.repository;
    this.enabled = config.enabled;
    this.language = config.language;
    this.policy = config.policy;
    this.demoEnabled = config.demoEnabled;
    this.maxConcurrency = config.maxConcurrency;
    this.maxQueueSize = config.maxQueueSize;
    this.maxPerMatch = config.maxPerMatch;
    this.canProcess = config.canProcess;
    this.getFencingContext = config.getFencingContext;
    this.onCommentaryPersisted = config.onCommentaryPersisted;

    this.queue = new CommentaryQueueService({
      maxConcurrency: config.maxConcurrency,
      maxQueueSize: config.maxQueueSize,
      maxPerMatch: config.maxPerMatch,
    });
  }

  public getStatus(): CommentaryEngineStatus {
    const qStats = this.queue.getStats();
    return {
      enabled: this.enabled,
      configured: this.client.isConfigured(),
      provider: 'gemini',
      model: this.client.model,
      language: this.language,
      policy: this.policy,
      demoEnabled: this.demoEnabled,
      maxConcurrency: this.maxConcurrency,
      maxQueueSize: this.maxQueueSize,
      maxPerMatch: this.maxPerMatch,
      queueDepth: qStats.depth,
      activeRequests: qStats.active,
      cooldownUntil:
        this.cooldownUntilMs > Date.now() ? new Date(this.cooldownUntilMs).toISOString() : null,
      generatedCount: this.generatedCount,
      skippedCount: this.skippedCount,
      rejectedCount: this.rejectedCount,
      lastRejectionReason: this.lastRejectionReason,
      failedCount: this.failedCount,
    };
  }

  /**
   * Fire-and-forget enqueue for a verified delivery event.
   * Returns `true` if queued, `false` if skipped by policy, cooldown, config, or dedupe.
   */
  public enqueueVerifiedDelivery(
    rawEvent: Omit<NormalizedDeliveryEvent, 'totalRuns' | 'isLegal'> & {
      totalRuns?: number;
      isLegal?: boolean;
    },
    options: { isDemo?: boolean } = {}
  ): boolean {
    if (!this.enabled || !this.client.isConfigured()) {
      this.skippedCount += 1;
      return false;
    }
    if (options.isDemo && !this.demoEnabled) {
      this.skippedCount += 1;
      return false;
    }
    if (this.canProcess && !this.canProcess()) {
      this.skippedCount += 1;
      return false;
    }
    if (Date.now() < this.cooldownUntilMs) {
      this.skippedCount += 1;
      return false;
    }

    let event: NormalizedDeliveryEvent;
    try {
      event = normalizeDeliveryEvent(rawEvent);
    } catch {
      this.skippedCount += 1;
      return false;
    }

    if (!isEventEligibleForCommentary(event, this.policy)) {
      this.skippedCount += 1;
      return false;
    }

    const eventKey = buildCommentaryEventKey(event);
    return this.queue.enqueue({
      eventKey,
      matchId: event.matchId,
      run: async () => {
        await this.processEvent(event, eventKey);
      },
    });
  }

  /**
   * Processes a single verified delivery directly (used by queue worker and integration tests).
   * Returns the persisted record if newly generated, or `null` if skipped/deduped/failed.
   */
  public async processEvent(
    event: NormalizedDeliveryEvent,
    explicitKey?: string
  ): Promise<PersistedAICommentaryRecord | null> {
    const eventKey = explicitKey ?? buildCommentaryEventKey(event);
    if (Date.now() < this.cooldownUntilMs) {
      this.skippedCount += 1;
      return null;
    }

    try {
      const alreadyExists = await this.repository.hasCommentary(
        eventKey,
        event.matchId,
        event.seq ?? null
      );
      if (alreadyExists) {
        this.queue.markCompleted(eventKey);
        this.skippedCount += 1;
        return null;
      }

      const text = await this.client.generateCommentary({
        systemInstruction: buildSystemInstruction(this.language),
        prompt: buildEventPrompt(event),
      });

      const validation = validateGeneratedCommentary(text, event);
      if (!validation.valid) {
        this.rejectedCount += 1;
        this.lastRejectionReason = validation.reason;
        this.queue.markCompleted(eventKey);
        console.warn(
          `[GeminiCommentary] Rejected ${eventKey} (${validation.reason}): ${validation.detail}`
        );
        return null;
      }

      const record: PersistedAICommentaryRecord = {
        eventKey,
        matchId: event.matchId,
        inningsNumber: event.inningsNumber,
        overNumber: event.overNumber,
        ballNumber: event.ballNumber,
        seq: event.seq ?? null,
        eventType: classifyCommentaryEvent(event),
        text,
        language: this.language,
        provider: 'gemini',
        model: this.client.model,
        source: 'ai_generated',
        sourceProvider: event.sourceProvider,
        createdAt: new Date().toISOString(),
      };

      const fencing = this.getFencingContext?.() ?? undefined;
      const inserted = await this.repository.saveCommentary(record, { fencing });
      this.queue.markCompleted(eventKey);

      if (!inserted) {
        this.skippedCount += 1;
        return null;
      }

      this.generatedCount += 1;
      this.onCommentaryPersisted?.(record);
      return record;
    } catch (error) {
      this.failedCount += 1;
      if (error instanceof GeminiApiError && error.code === 'quota_or_rate_limit') {
        const cooldownSeconds = error.retryAfterSeconds ?? 60;
        this.cooldownUntilMs = Date.now() + cooldownSeconds * 1000;
        console.warn(
          `[GeminiCommentary] Quota exhausted (429). Entering cooldown for ${cooldownSeconds}s.`
        );
      } else {
        const msg = error instanceof Error ? error.message : String(error);
        console.warn(`[GeminiCommentary] Skipped ${eventKey}: ${msg}`);
      }
      return null;
    }
  }

  public async listMatchCommentary(
    matchId: string,
    limit = 50
  ): Promise<PersistedAICommentaryRecord[]> {
    return this.repository.listByMatch(matchId, limit);
  }

  public async stop(): Promise<void> {
    await this.queue.stop();
  }
}
