import type { GeneratedAICommentary, VerifiedBallEventInput } from './ai.types';
import type { GroqClient } from './groq.client';

/**
 * Generates short, punchy AI commentary from VERIFIED ball-level events.
 *
 * Guarantees:
 * - Never blocks live score updates (caller can invoke via `enqueue()`).
 * - Deduplicates by `eventKey` so the same delivery is never generated twice.
 * - Fails gracefully when Groq is unconfigured or errors.
 * - Always tags output as `source: 'ai_generated'`.
 */
export class CommentaryGeneratorService {
  private readonly groq: GroqClient;
  private readonly cache = new Map<string, GeneratedAICommentary>();
  private readonly inFlight = new Set<string>();

  constructor(groq: GroqClient) {
    this.groq = groq;
  }

  public getCached(eventKey: string): GeneratedAICommentary | null {
    return this.cache.get(eventKey) ?? null;
  }

  /**
   * Fire-and-forget enqueue helper for real-time pipelines.
   * Never throws or delays score persistence/broadcasting.
   */
  public enqueue(event: VerifiedBallEventInput): void {
    if (!this.groq.isConfigured()) return;
    if (this.cache.has(event.eventKey) || this.inFlight.has(event.eventKey)) return;

    void this.generateForEvent(event).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error);
      console.warn(`[AI Commentary] Skipped event ${event.eventKey}: ${reason}`);
    });
  }

  public async generateForEvent(
    event: VerifiedBallEventInput
  ): Promise<GeneratedAICommentary | null> {
    if (!this.groq.isConfigured()) {
      return null;
    }

    const existing = this.cache.get(event.eventKey);
    if (existing) {
      return existing;
    }

    if (this.inFlight.has(event.eventKey)) {
      return null;
    }

    this.inFlight.add(event.eventKey);

    try {
      const outcomeDescription = event.isWicket
        ? `WICKET (${event.wicketType ?? 'out'})`
        : event.extraType
        ? `${event.extraType} (+${event.extraRuns} extra, ${event.batsmanRuns} bat runs)`
        : `${event.batsmanRuns} run${event.batsmanRuns === 1 ? '' : 's'}`;

      const prompt = [
        `Innings ${event.inningsNumber}, Over ${event.overNumber}.${event.ballInOver}`,
        `Batting team: ${event.battingTeam}, Bowling team: ${event.bowlingTeam}`,
        `Verified event: ${outcomeDescription}`,
        'Write ONE concise, energetic cricket commentary sentence (max 22 words). Do NOT invent player names, shot types, or facts not listed above.',
      ].join('\n');

      const text = await this.groq.createChatCompletion({
        messages: [
          {
            role: 'system',
            content:
              'You are a concise cricket commentator. Only describe the exact verified event facts provided. Never invent names, speeds, or shot details.',
          },
          { role: 'user', content: prompt },
        ],
        temperature: 0.5,
        maxTokens: 64,
      });

      const result: GeneratedAICommentary = {
        eventKey: event.eventKey,
        text,
        source: 'ai_generated',
        model: this.groq.model,
        generatedAt: new Date().toISOString(),
      };

      this.cache.set(event.eventKey, result);
      return result;
    } finally {
      this.inFlight.delete(event.eventKey);
    }
  }
}
