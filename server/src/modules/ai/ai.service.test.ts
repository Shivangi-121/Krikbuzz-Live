import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CommentaryGeneratorService } from './commentaryGenerator.service';
import type { GroqClient } from './groq.client';
import { MatchAssistantService } from './matchAssistant.service';
import type { VerifiedMatchFacts } from './ai.types';

function createMockGroq(configured: boolean, reply = 'Great shot for six!'): GroqClient {
  let calls = 0;
  return {
    model: 'mock-model',
    isConfigured: () => configured,
    createChatCompletion: async () => {
      calls++;
      if (reply === '__FAIL__') throw new Error('Groq outage');
      return `${reply} (#${calls})`;
    },
  } as unknown as GroqClient;
}

const SAMPLE_FACTS: VerifiedMatchFacts = {
  matchId: 'australia-vs-new-zealand',
  title: 'Australia vs New Zealand',
  status: 'LIVE',
  statusText: 'End of day',
  tournament: 'Test Series',
  format: 'TEST',
  venue: 'MCG, Melbourne',
  currentInnings: 1,
  inningsSummary: [
    {
      inningsNumber: 1,
      teamName: 'Australia',
      runs: 81,
      wickets: 3,
      overs: '29',
      runRate: '2.79',
    },
  ],
  topBatter: {
    name: 'Travis Head',
    runs: 48,
    balls: 68,
    fours: 5,
    sixes: 0,
    strikeRate: '70.59',
  },
  topBowler: {
    name: 'Kyle Jamieson',
    wickets: 2,
    runs: 37,
    overs: '11',
    economy: '3.36',
  },
  target: null,
  requiredRunRate: null,
};

describe('CommentaryGeneratorService', () => {
  it('returns null when Groq is unconfigured', async () => {
    const svc = new CommentaryGeneratorService(createMockGroq(false));
    const result = await svc.generateForEvent({
      eventKey: 'm1:1',
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      inningsNumber: 1,
      overNumber: 0,
      ballInOver: 1,
      batsmanRuns: 6,
      extraRuns: 0,
      extraType: null,
      isWicket: false,
      wicketType: null,
    });
    assert.equal(result, null);
  });

  it('generates and caches AI commentary without duplicating requests', async () => {
    const svc = new CommentaryGeneratorService(createMockGroq(true, 'Massive hit!'));
    const ev = {
      eventKey: 'm1:2',
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      inningsNumber: 1,
      overNumber: 0,
      ballInOver: 2,
      batsmanRuns: 6,
      extraRuns: 0,
      extraType: null,
      isWicket: false,
      wicketType: null,
    };
    const first = await svc.generateForEvent(ev);
    const second = await svc.generateForEvent(ev);

    assert.equal(first?.source, 'ai_generated');
    assert.equal(first?.text, 'Massive hit! (#1)');
    assert.equal(second?.text, 'Massive hit! (#1)'); // Cached!
  });
});

describe('MatchAssistantService', () => {
  it('returns verified factual summary with aiUsed=false when Groq is unconfigured', async () => {
    const assistant = new MatchAssistantService(createMockGroq(false));
    const res = await assistant.answerQuestion('Who has scored the most runs?', SAMPLE_FACTS);

    assert.equal(res.source, 'verified_match_data');
    assert.equal(res.aiUsed, false);
    assert.ok(res.answer.includes('Travis Head'));
    assert.ok(res.answer.includes('Kyle Jamieson'));
  });

  it('uses Groq when configured and keeps source as verified_match_data', async () => {
    const assistant = new MatchAssistantService(
      createMockGroq(true, 'Travis Head leads with 48 runs.')
    );
    const res = await assistant.answerQuestion('Who is top scorer?', SAMPLE_FACTS);

    assert.equal(res.source, 'verified_match_data');
    assert.equal(res.aiUsed, true);
    assert.equal(res.model, 'mock-model');
    assert.ok(res.answer.includes('Travis Head leads with 48 runs.'));
  });
});
