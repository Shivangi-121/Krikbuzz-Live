import type {
  NormalizedMatchDetail,
  NormalizedScorecard,
} from '../cricket-data/cricketData.types';
import type { CommentaryGenerationClient } from '../commentary/commentary.types';
import type { AskTheMatchResponse, VerifiedMatchFacts } from './ai.types';
import { GroqApiError, type GroqClient } from './groq.client';

/**
 * Extracts strictly verified factual statistics from match details and scorecard.
 * Zero invented facts or guesses.
 */
export function buildVerifiedMatchFacts(
  match: NormalizedMatchDetail,
  scorecard: NormalizedScorecard | null
): VerifiedMatchFacts {
  let topBatter: VerifiedMatchFacts['topBatter'] = null;
  let topBowler: VerifiedMatchFacts['topBowler'] = null;

  if (scorecard) {
    for (const inn of scorecard.innings) {
      for (const b of inn.batting) {
        if (!topBatter || b.runs > topBatter.runs) {
          topBatter = {
            name: b.playerName,
            runs: b.runs,
            balls: b.balls,
            fours: b.fours,
            sixes: b.sixes,
            strikeRate: b.strikeRate,
          };
        }
      }
      for (const bw of inn.bowling) {
        if (
          !topBowler ||
          bw.wickets > topBowler.wickets ||
          (bw.wickets === topBowler.wickets && bw.runs < topBowler.runs)
        ) {
          topBowler = {
            name: bw.playerName,
            wickets: bw.wickets,
            runs: bw.runs,
            overs: bw.overs,
            economy: bw.economy,
          };
        }
      }
    }
  }

  return {
    matchId: match.externalId,
    title: match.title,
    status: match.status,
    statusText: match.statusText,
    tournament: match.tournament,
    format: match.format,
    venue: match.venue,
    currentInnings: match.currentInnings,
    inningsSummary: match.innings.map((inn) => ({
      inningsNumber: inn.inningsNumber,
      teamName: inn.teamName,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: inn.overs,
      runRate: inn.runRate,
    })),
    topBatter,
    topBowler,
    target: match.target,
    requiredRunRate: match.requiredRunRate,
  };
}

export interface PersistedMatchForFacts {
  id: string;
  title: string;
  status: 'UPCOMING' | 'LIVE' | 'COMPLETED';
  statusText: string | null;
  tournament: string | null;
  format: string | null;
  venue: string | null;
  currentInnings: number;
  innings: Array<{
    inningsNumber: number;
    battingTeam: string;
    totalRuns: number;
    wickets: number;
    legalBalls: number;
  }>;
}

function formatOversFromLegalBalls(legalBalls: number): string {
  const safe = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

/**
 * Extracts strictly verified factual statistics from a persisted PostgreSQL match (e.g. `demo`).
 * Does not invent player names, top scorers, or commentary.
 */
export function buildVerifiedMatchFactsFromDb(
  match: PersistedMatchForFacts
): VerifiedMatchFacts {
  return {
    matchId: match.id,
    title: match.title,
    status: match.status,
    statusText: match.statusText,
    tournament: match.tournament,
    format: match.format,
    venue: match.venue,
    currentInnings: match.currentInnings,
    inningsSummary: match.innings.map((inn) => ({
      inningsNumber: inn.inningsNumber,
      teamName: inn.battingTeam,
      runs: inn.totalRuns,
      wickets: inn.wickets,
      overs: formatOversFromLegalBalls(inn.legalBalls),
      runRate: inn.legalBalls > 0 ? ((inn.totalRuns / inn.legalBalls) * 6).toFixed(2) : null,
    })),
    topBatter: null,
    topBowler: null,
    target: null,
    requiredRunRate: null,
  };
}

/**
 * Grounded "Ask the Match" assistant.
 *
 * Dual-provider architecture:
 * - PRIMARY: Groq (existing `GroqClient`).
 * - FALLBACK: Gemini (official `@google/genai` client, used ONLY when Groq fails
 *   with an eligible provider error or is temporarily on bounded cooldown).
 * - Always passes the exact same VERIFIED_MATCH_FACTS JSON to both providers.
 * - Never retries either provider repeatedly within a single user request.
 * - Never exposes raw internal API errors or keys.
 */
export class MatchAssistantService {
  private readonly groq: GroqClient;
  private readonly geminiFallback: CommentaryGenerationClient | undefined;
  private groqCooldownUntilMs = 0;

  constructor(groq: GroqClient, geminiFallback?: CommentaryGenerationClient) {
    this.groq = groq;
    this.geminiFallback = geminiFallback;
  }

  public isAiConfigured(): boolean {
    return this.groq.isConfigured() || Boolean(this.geminiFallback?.isConfigured());
  }

  public getGroqCooldownUntil(): string | null {
    return this.groqCooldownUntilMs > Date.now()
      ? new Date(this.groqCooldownUntilMs).toISOString()
      : null;
  }

  private setGroqCooldown(error: unknown): void {
    const retryRaw =
      error instanceof GroqApiError && error.retryAfter && /^\d+$/.test(error.retryAfter.trim())
        ? Number(error.retryAfter.trim())
        : 60;
    // Bounded cooldown [15s, 300s] — never permanently disables Groq after a single 429.
    const boundedSec = Math.min(Math.max(retryRaw, 15), 300);
    this.groqCooldownUntilMs = Date.now() + boundedSec * 1000;
  }

  private buildPrompts(question: string, facts: VerifiedMatchFacts): {
    systemPrompt: string;
    userPrompt: string;
  } {
    return {
      systemPrompt: [
        'You are Krikbuzz Live "Ask the Match", a cricket analyst assistant.',
        'Answer strictly using the VERIFIED_MATCH_FACTS JSON provided by the backend.',
        'If a requested statistic (like required run rate, last over, or player stat) is null or missing from the JSON, explicitly state that it is currently unavailable.',
        'Never invent scores, player names, wickets, or commentary. Keep answers concise (2-4 sentences).',
      ].join(' '),
      userPrompt: `VERIFIED_MATCH_FACTS:\n${JSON.stringify(facts)}\n\nQUESTION: ${question}`,
    };
  }

  private validateAnswer(text: string): string | null {
    const trimmed = text.trim();
    if (trimmed.length < 3 || trimmed.length > 1500) {
      return null;
    }
    return trimmed;
  }

  public async answerQuestion(
    question: string,
    facts: VerifiedMatchFacts
  ): Promise<AskTheMatchResponse> {
    if (!this.isAiConfigured()) {
      const summaryLines = facts.inningsSummary.map(
        (inn) =>
          `${inn.teamName}: ${inn.runs}/${inn.wickets} (${inn.overs} ov${
            inn.runRate ? `, RR ${inn.runRate}` : ''
          })`
      );
      const fallbackParts = [
        `AI assistant is not configured (no AI provider key is set on the server).`,
        `Verified match summary for ${facts.title}: ${
          summaryLines.length > 0 ? summaryLines.join(' | ') : 'scores currently unavailable'
        }.`,
      ];
      if (facts.topBatter) {
        fallbackParts.push(
          `Top scorer: ${facts.topBatter.name} (${facts.topBatter.runs} off ${facts.topBatter.balls} balls).`
        );
      }
      if (facts.topBowler) {
        fallbackParts.push(
          `Leading wicket-taker: ${facts.topBowler.name} (${facts.topBowler.wickets}/${facts.topBowler.runs} in ${facts.topBowler.overs} ov).`
        );
      }

      return {
        answer: fallbackParts.join(' '),
        source: 'verified_match_data',
        aiUsed: false,
        model: null,
        provider: null,
        fallbackUsed: false,
        cacheHit: false,
      };
    }

    const { systemPrompt, userPrompt } = this.buildPrompts(question, facts);
    let fallbackReason: string | null = null;
    let groqError: unknown = null;

    // 1. PRIMARY: Groq (skipped temporarily only if on bounded cooldown)
    if (this.groq.isConfigured() && Date.now() >= this.groqCooldownUntilMs) {
      const started = Date.now();
      try {
        const rawAnswer = await this.groq.createChatCompletion({
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.2,
          maxTokens: 220,
        });
        const validated = this.validateAnswer(rawAnswer);
        if (!validated) {
          fallbackReason = 'groq_invalid_answer';
          console.log(
            `[AskAssistant] provider=groq result=invalid durationMs=${Date.now() - started} matchId=${facts.matchId}`
          );
        } else {
          console.log(
            `[AskAssistant] provider=groq result=ok durationMs=${Date.now() - started} matchId=${facts.matchId}`
          );
          return {
            answer: validated,
            source: 'verified_match_data',
            aiUsed: true,
            model: this.groq.model,
            provider: 'groq',
            fallbackUsed: false,
            cacheHit: false,
          };
        }
      } catch (err) {
        groqError = err;
        fallbackReason = err instanceof GroqApiError ? `groq_${err.code}` : 'groq_error';
        if (err instanceof GroqApiError && (err.statusCode === 429 || err.statusCode >= 500)) {
          this.setGroqCooldown(err);
        }
        console.log(
          `[AskAssistant] provider=groq result=failed reason=${fallbackReason} durationMs=${Date.now() - started} matchId=${facts.matchId}`
        );
      }
    } else if (this.groq.isConfigured()) {
      fallbackReason = 'groq_cooldown';
    } else {
      fallbackReason = 'groq_unconfigured';
    }

    // 2. FALLBACK: Gemini (at most ONCE per request, only when Groq could not answer validly)
    if (this.geminiFallback?.isConfigured()) {
      const started = Date.now();
      try {
        const rawGemini = await this.geminiFallback.generateCommentary({
          systemInstruction: systemPrompt,
          prompt: userPrompt,
          maxOutputTokens: 240,
          temperature: 0.2,
        });
        const validated = this.validateAnswer(rawGemini);
        if (!validated) {
          console.log(
            `[AskAssistant] provider=gemini result=invalid fallbackReason=${fallbackReason} durationMs=${Date.now() - started} matchId=${facts.matchId}`
          );
        } else {
          console.log(
            `[AskAssistant] provider=gemini result=ok fallbackReason=${fallbackReason} durationMs=${Date.now() - started} matchId=${facts.matchId}`
          );
          return {
            answer: validated,
            source: 'verified_match_data',
            aiUsed: true,
            model: this.geminiFallback.model,
            provider: 'gemini',
            fallbackUsed: true,
            cacheHit: false,
          };
        }
      } catch (gemErr) {
        console.log(
          `[AskAssistant] provider=gemini result=failed fallbackReason=${fallbackReason} durationMs=${Date.now() - started} matchId=${facts.matchId}`
        );
      }
    }

    // 3. Both providers failed or unavailable — return safe operational error (never fabricate an answer).
    if (groqError instanceof GroqApiError && !this.geminiFallback?.isConfigured()) {
      throw groqError;
    }
    throw new GroqApiError(
      'AI assistant is temporarily unavailable. Please try again in a little while.',
      503,
      'provider_unavailable'
    );
  }
}
