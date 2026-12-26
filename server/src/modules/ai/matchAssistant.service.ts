import type {
  NormalizedMatchDetail,
  NormalizedScorecard,
} from '../cricket-data/cricketData.types';
import type { AskTheMatchResponse, VerifiedMatchFacts } from './ai.types';
import type { GroqClient } from './groq.client';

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

/**
 * Grounded "Ask the Match" assistant.
 * Always passes ONLY verified backend facts to Groq and forbids hallucination.
 */
export class MatchAssistantService {
  private readonly groq: GroqClient;

  constructor(groq: GroqClient) {
    this.groq = groq;
  }

  public isAiConfigured(): boolean {
    return this.groq.isConfigured();
  }

  public async answerQuestion(
    question: string,
    facts: VerifiedMatchFacts
  ): Promise<AskTheMatchResponse> {
    if (!this.groq.isConfigured()) {
      const summaryLines = facts.inningsSummary.map(
        (inn) =>
          `${inn.teamName}: ${inn.runs}/${inn.wickets} (${inn.overs} ov${
            inn.runRate ? `, RR ${inn.runRate}` : ''
          })`
      );
      const fallbackParts = [
        `AI assistant is not configured (GROQ_API_KEY is missing on the server).`,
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
      };
    }

    const answer = await this.groq.createChatCompletion({
      messages: [
        {
          role: 'system',
          content: [
            'You are Krikbuzz Live "Ask the Match", a cricket analyst assistant.',
            'Answer strictly using the VERIFIED_MATCH_FACTS JSON provided by the backend.',
            'If a requested statistic (like required run rate, last over, or player stat) is null or missing from the JSON, explicitly state that it is currently unavailable.',
            'Never invent scores, player names, wickets, or commentary. Keep answers concise (2-4 sentences).',
          ].join(' '),
        },
        {
          role: 'user',
          content: `VERIFIED_MATCH_FACTS:\n${JSON.stringify(facts)}\n\nQUESTION: ${question}`,
        },
      ],
      temperature: 0.2,
      maxTokens: 220,
    });

    return {
      answer,
      source: 'verified_match_data',
      aiUsed: true,
      model: this.groq.model,
    };
  }
}
