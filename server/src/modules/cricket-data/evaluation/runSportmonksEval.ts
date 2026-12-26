import dotenv from 'dotenv';
import type { MatchCandidate } from '../commentary/matchMatcher';
import {
  extractCaptainsFromFixture,
  findBestSportmonksFixture,
  SportmonksEvalClient,
} from './sportmonksEval.client';

dotenv.config();

const TARGET_MATCHES: MatchCandidate[] = [
  {
    provider: 'sportscore',
    externalId: 'australia-vs-new-zealand',
    teamA: 'Australia',
    teamB: 'New Zealand',
    tournament: 'Test Series Australia vs New Zealand',
    format: 'TEST',
    venue: 'Melbourne Cricket Ground, Melbourne',
    startedAt: '2026-12-25T23:30:00Z',
  },
  {
    provider: 'sportscore',
    externalId: 'england-vs-south-africa',
    teamA: 'South Africa',
    teamB: 'England',
    tournament: 'Test Series South Africa vs England',
    format: 'TEST',
    venue: null,
    startedAt: '2026-12-26T08:00:00Z',
  },
  {
    provider: 'sportscore',
    externalId: 'india-women-vs-south-africa-women',
    teamA: 'South Africa Women',
    teamB: 'India Women',
    tournament: 'T20 Series South Africa Women vs India Women',
    format: 'T20',
    venue: null,
    startedAt: '2026-12-26T15:00:00Z',
  },
];

async function main(): Promise<void> {
  const client = new SportmonksEvalClient();
  if (!client.isConfigured()) {
    console.error('SPORTMONKS_API_TOKEN is missing from server/.env');
    process.exit(1);
  }

  const fixtures = await client.fetchFixturesBetween('2026-12-23', '2026-12-29');

  console.log(`=== Sportmonks Evaluation Summary ===`);
  console.log(`API requests made: ${client.requestCount}`);
  console.log(`Rate limit remaining: ${client.lastRateLimitRemaining ?? 'unknown'}`);
  console.log(`Total fixtures returned (2026-12-23..2026-12-29): ${fixtures.length}`);
  console.log('');

  console.log('--- Fixtures available on this token ---');
  for (const fx of fixtures) {
    const captains = extractCaptainsFromFixture(fx);
    console.log(
      `#${fx.id} | ${fx.type ?? '?'} | ${fx.status ?? '?'} | ${fx.localteam?.name ?? '?'} vs ${
        fx.visitorteam?.name ?? '?'
      } | league=${fx.league?.name ?? '?'} | lineup=${fx.lineup?.length ?? 0} | captains=${
        captains.length
      }`
    );
    for (const c of captains) {
      console.log(
        `   captain: ${c.fullName} (id=${c.playerId}, team=${c.teamName}) | imgVerified=${c.imageVerifiedForPlayer} (${c.imageReason})`
      );
    }
  }

  console.log('');
  console.log('--- Target Live Match Matching ---');
  for (const target of TARGET_MATCHES) {
    const { fixture, confidence } = findBestSportmonksFixture(target, fixtures);
    if (!fixture) {
      console.log(
        `[NOT FOUND] ${target.teamA} vs ${target.teamB} (${target.format}) — no matching fixture returned by this Sportmonks plan.`
      );
      continue;
    }

    const captains = extractCaptainsFromFixture(fixture);
    console.log(
      `[MATCHED ${confidence}] ${target.teamA} vs ${target.teamB} -> #${fixture.id} | lineup=${
        fixture.lineup?.length ?? 0
      } | captains=${captains.length}`
    );
    for (const c of captains) {
      console.log(
        `   - ${c.teamName}: ${c.fullName} (id=${c.playerId}) | imgVerified=${c.imageVerifiedForPlayer} (${c.imageReason})`
      );
    }
  }
}

main().catch((err: unknown) => {
  console.error('Evaluation failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
