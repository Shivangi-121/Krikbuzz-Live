import { z } from 'zod';
import type {
  NormalizedBatterRow,
  NormalizedBowlerRow,
  NormalizedCommentary,
  NormalizedCommentaryEvent,
  NormalizedInningsScore,
  NormalizedLiveMatch,
  NormalizedMatchDetail,
  NormalizedMatchStatus,
  NormalizedPlayer,
  NormalizedScorecard,
  NormalizedScorecardInnings,
} from './cricketData.types';

// ─── Minimal Zod schemas validating upstream Sportmonks v2 shapes ───

const teamSchema = z
  .object({
    id: z.number(),
    name: z.string(),
    code: z.string().nullable().optional(),
    image_path: z.string().nullable().optional(),
  })
  .passthrough();

const runSchema = z
  .object({
    team_id: z.number(),
    inning: z.number(),
    score: z.number().nullable().optional(),
    wickets: z.number().nullable().optional(),
    overs: z.union([z.number(), z.string()]).nullable().optional(),
  })
  .passthrough();

const battingSchema = z
  .object({
    player_id: z.number().nullable().optional(),
    team_id: z.number().nullable().optional(),
    scoreboard: z.string().nullable().optional(),
    score: z.number().nullable().optional(),
    ball: z.number().nullable().optional(),
    four_x: z.number().nullable().optional(),
    six_x: z.number().nullable().optional(),
    rate: z.union([z.number(), z.string()]).nullable().optional(),
    active: z.boolean().nullable().optional(),
    batsman: z.object({ fullname: z.string().optional() }).passthrough().nullable().optional(),
    result: z.object({ name: z.string().optional() }).passthrough().nullable().optional(),
  })
  .passthrough();

const bowlingSchema = z
  .object({
    player_id: z.number().nullable().optional(),
    team_id: z.number().nullable().optional(),
    scoreboard: z.string().nullable().optional(),
    overs: z.union([z.number(), z.string()]).nullable().optional(),
    medians: z.number().nullable().optional(),
    runs: z.number().nullable().optional(),
    wickets: z.number().nullable().optional(),
    rate: z.union([z.number(), z.string()]).nullable().optional(),
    bowler: z.object({ fullname: z.string().optional() }).passthrough().nullable().optional(),
  })
  .passthrough();

const ballSchema = z
  .object({
    id: z.number(),
    scoreboard: z.string().nullable().optional(),
    ball: z.union([z.number(), z.string()]).nullable().optional(),
    commentary: z.string().nullable().optional(),
    updated_at: z.string().nullable().optional(),
    score: z
      .object({
        runs: z.number().nullable().optional(),
        bye: z.number().nullable().optional(),
        leg_bye: z.number().nullable().optional(),
        noball: z.number().nullable().optional(),
        noball_runs: z.number().nullable().optional(),
        is_wicket: z.boolean().nullable().optional(),
        four: z.boolean().nullable().optional(),
        six: z.boolean().nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();

const lineupSchema = z
  .object({
    id: z.number(),
    fullname: z.string().optional(),
    image_path: z.string().nullable().optional(),
    position: z.object({ name: z.string().optional() }).passthrough().nullable().optional(),
    lineup: z
      .object({
        team_id: z.number().optional(),
        captain: z.boolean().nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();

export const sportmonksFixtureSchema = z
  .object({
    id: z.number(),
    type: z.string().nullable().optional(),
    status: z.string().nullable().optional(),
    live: z.boolean().nullable().optional(),
    note: z.string().nullable().optional(),
    starting_at: z.string().nullable().optional(),
    localteam: teamSchema.nullable().optional(),
    visitorteam: teamSchema.nullable().optional(),
    league: z.object({ name: z.string().optional() }).passthrough().nullable().optional(),
    venue: z
      .object({
        name: z.string().optional(),
        city: z.string().nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    runs: z.array(runSchema).optional(),
    batting: z.array(battingSchema).optional(),
    bowling: z.array(bowlingSchema).optional(),
    balls: z.array(ballSchema).optional(),
    lineup: z.array(lineupSchema).optional(),
  })
  .passthrough();

export type SportmonksFixture = z.infer<typeof sportmonksFixtureSchema>;

export const sportmonksFixturesEnvelopeSchema = z.object({
  data: z.array(sportmonksFixtureSchema),
});

export const sportmonksSingleFixtureEnvelopeSchema = z.object({
  data: sportmonksFixtureSchema.nullable(),
});

// ─── Mapping Helpers ─────────────────────────────────────────

const PROVIDER_NAME = 'sportmonks';

export function mapSportmonksStatus(
  status: string | null | undefined,
  liveFlag: boolean | null | undefined
): NormalizedMatchStatus {
  const upper = (status ?? '').trim().toUpperCase();

  if (
    upper.includes('FINISH') ||
    upper.includes('COMPLET') ||
    upper === 'FT' ||
    upper === 'AET'
  ) {
    return 'COMPLETED';
  }
  if (upper.includes('ABAN') || upper.includes('CANCEL') || upper === 'POSTP') {
    return 'ABANDONED';
  }
  if (
    liveFlag === true ||
    upper.includes('INNINGS') ||
    upper.includes('LIVE') ||
    upper.includes('BREAK') ||
    upper.includes('STUMPS') ||
    upper.includes('DELAY') ||
    upper.includes('LUNCH') ||
    upper.includes('TEA')
  ) {
    return 'LIVE';
  }
  return 'UPCOMING';
}

function parseOversString(overs: number | string | null | undefined): string {
  if (overs === null || overs === undefined) return '0.0';
  return String(overs);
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

function parseInningsFromScoreboard(scoreboard: string | null | undefined): number {
  if (!scoreboard) return 1;
  const match = scoreboard.match(/(\d+)/);
  return match ? Number(match[1]) : 1;
}

function parseOverAndBall(ballVal: number | string | null | undefined): {
  overNumber: number;
  ballInOver: number;
} {
  if (ballVal === null || ballVal === undefined) {
    return { overNumber: 0, ballInOver: 0 };
  }
  const parts = String(ballVal).split('.');
  return {
    overNumber: Number(parts[0]) || 0,
    ballInOver: Number(parts[1] ?? '0') || 0,
  };
}

function makeTeamCode(name: string, explicitCode?: string | null): string {
  if (explicitCode && explicitCode.trim().length > 0) {
    return explicitCode.trim().toUpperCase();
  }
  return name
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 3)
    .toUpperCase();
}

export function mapSportmonksFixtureToLiveMatch(
  fixture: SportmonksFixture,
  syncedAtIso: string
): NormalizedLiveMatch {
  const localName = fixture.localteam?.name ?? 'TBD';
  const visitorName = fixture.visitorteam?.name ?? 'TBD';
  const findVerifiedCaptain = (teamId: string) => {
    const entry = (fixture.lineup ?? []).find(
      (player) =>
        String(player.lineup?.team_id ?? '') === teamId && player.lineup?.captain === true
    );
    if (!entry || !entry.fullname) return null;
    return {
      id: String(entry.id),
      name: entry.fullname,
      imageUrl: entry.image_path ?? null,
      role: 'Captain' as const,
    };
  };

  const localId = String(fixture.localteam?.id ?? 'local');
  const visitorId = String(fixture.visitorteam?.id ?? 'visitor');
  const teamA = {
    id: localId,
    name: localName,
    code: makeTeamCode(localName, fixture.localteam?.code),
    logoUrl: fixture.localteam?.image_path ?? null,
    captain: findVerifiedCaptain(localId),
  };
  const teamB = {
    id: visitorId,
    name: visitorName,
    code: makeTeamCode(visitorName, fixture.visitorteam?.code),
    logoUrl: fixture.visitorteam?.image_path ?? null,
    captain: findVerifiedCaptain(visitorId),
  };

  const runsList = [...(fixture.runs ?? [])].sort((a, b) => a.inning - b.inning);
  const innings: NormalizedInningsScore[] = runsList.map((entry) => {
    const isTeamA = String(entry.team_id) === teamA.id;
    const team = isTeamA ? teamA : teamB;
    const overs = parseOversString(entry.overs);
    const score = entry.score ?? 0;
    return {
      inningsNumber: entry.inning,
      teamId: team.id,
      teamName: team.name,
      teamCode: team.code,
      runs: score,
      wickets: entry.wickets ?? 0,
      overs,
      runRate: computeRunRate(score, entry.overs),
    };
  });

  const current = innings[innings.length - 1] ?? null;
  const previous = innings.length >= 2 ? innings[innings.length - 2] : null;
  const battingTeam = current ? current.teamName : null;
  const bowlingTeam = current
    ? current.teamId === teamA.id
      ? teamB.name
      : teamA.name
    : null;

  const target = previous ? previous.runs + 1 : null;
  const venueParts = [fixture.venue?.name, fixture.venue?.city].filter(Boolean);

  return {
    provider: PROVIDER_NAME,
    externalId: String(fixture.id),
    title: `${teamA.name} vs ${teamB.name}`,
    teamA,
    teamB,
    tournament: fixture.league?.name ?? null,
    format: fixture.type ?? null,
    venue: venueParts.length > 0 ? venueParts.join(', ') : null,
    status: mapSportmonksStatus(fixture.status, fixture.live),
    statusText: fixture.note ?? fixture.status ?? null,
    currentInnings: current?.inningsNumber ?? 1,
    battingTeam,
    bowlingTeam,
    score: current?.runs ?? null,
    wickets: current?.wickets ?? null,
    overs: current?.overs ?? null,
    runRate: current?.runRate ?? null,
    requiredRunRate: null,
    target,
    innings,
    startedAt: fixture.starting_at ?? null,
    lastSyncedAt: syncedAtIso,
  };
}

export function mapSportmonksPlayers(fixture: SportmonksFixture): NormalizedPlayer[] {
  return (fixture.lineup ?? []).map((player) => ({
    id: String(player.id),
    name: player.fullname ?? `Player ${player.id}`,
    teamId: String(player.lineup?.team_id ?? ''),
    role: player.position?.name ?? null,
  }));
}

export function mapSportmonksMatchDetail(
  fixture: SportmonksFixture,
  syncedAtIso: string
): NormalizedMatchDetail {
  return {
    ...mapSportmonksFixtureToLiveMatch(fixture, syncedAtIso),
    players: mapSportmonksPlayers(fixture),
  };
}

export function mapSportmonksScorecard(
  fixture: SportmonksFixture,
  syncedAtIso: string
): NormalizedScorecard {
  const runsByInning = new Map<number, NormalizedInningsScore>();
  const base = mapSportmonksFixtureToLiveMatch(fixture, syncedAtIso);
  for (const inn of base.innings) {
    runsByInning.set(inn.inningsNumber, inn);
  }

  const inningsNumbers = new Set<number>(runsByInning.keys());
  for (const b of fixture.batting ?? []) inningsNumbers.add(parseInningsFromScoreboard(b.scoreboard));
  for (const b of fixture.bowling ?? []) inningsNumbers.add(parseInningsFromScoreboard(b.scoreboard));

  const sortedInnings = [...inningsNumbers].sort((a, b) => a - b);
  const scorecardInnings: NormalizedScorecardInnings[] = sortedInnings.map((innNum) => {
    const meta = runsByInning.get(innNum);
    const batting: NormalizedBatterRow[] = (fixture.batting ?? [])
      .filter((row) => parseInningsFromScoreboard(row.scoreboard) === innNum)
      .map((row, idx) => ({
        playerId: String(row.player_id ?? `bat-${idx}`),
        playerName: row.batsman?.fullname ?? `Batter ${row.player_id ?? idx + 1}`,
        runs: row.score ?? 0,
        balls: row.ball ?? 0,
        fours: row.four_x ?? 0,
        sixes: row.six_x ?? 0,
        strikeRate: row.rate !== null && row.rate !== undefined ? String(row.rate) : null,
        dismissal: row.result?.name ?? null,
        isActive: row.active === true,
      }));

    const bowling: NormalizedBowlerRow[] = (fixture.bowling ?? [])
      .filter((row) => parseInningsFromScoreboard(row.scoreboard) === innNum)
      .map((row, idx) => ({
        playerId: String(row.player_id ?? `bowl-${idx}`),
        playerName: row.bowler?.fullname ?? `Bowler ${row.player_id ?? idx + 1}`,
        overs: parseOversString(row.overs),
        maidens: row.medians ?? 0,
        runs: row.runs ?? 0,
        wickets: row.wickets ?? 0,
        economy: row.rate !== null && row.rate !== undefined ? String(row.rate) : null,
      }));

    return {
      inningsNumber: innNum,
      battingTeam: meta?.teamName ?? `Innings ${innNum}`,
      runs: meta?.runs ?? 0,
      wickets: meta?.wickets ?? 0,
      overs: meta?.overs ?? '0.0',
      batting,
      bowling,
    };
  });

  return {
    provider: PROVIDER_NAME,
    externalId: String(fixture.id),
    innings: scorecardInnings,
    lastSyncedAt: syncedAtIso,
  };
}

export function mapSportmonksCommentary(
  fixture: SportmonksFixture,
  syncedAtIso: string
): NormalizedCommentary {
  const rawBalls = fixture.balls ?? [];
  const events: NormalizedCommentaryEvent[] = rawBalls.map((ball) => {
    const { overNumber, ballInOver } = parseOverAndBall(ball.ball);
    const runs = ball.score?.runs ?? 0;
    const extraRuns =
      (ball.score?.bye ?? 0) +
      (ball.score?.leg_bye ?? 0) +
      (ball.score?.noball_runs ?? 0);
    const isFour = ball.score?.four === true;
    const isSix = ball.score?.six === true;
    const text = ball.commentary && ball.commentary.trim().length > 0 ? ball.commentary.trim() : null;

    return {
      externalEventId: String(ball.id),
      inningsNumber: parseInningsFromScoreboard(ball.scoreboard),
      overNumber,
      ballInOver,
      runs,
      extraRuns,
      isWicket: ball.score?.is_wicket === true,
      isBoundary: isFour || isSix,
      isFour,
      isSix,
      commentary: text,
      commentarySource: text ? 'provider' : null,
      timestamp: ball.updated_at ?? null,
    };
  });

  const hasTextCommentary = events.some((event) => event.commentary !== null);

  return {
    provider: PROVIDER_NAME,
    externalId: String(fixture.id),
    available: events.length > 0 && hasTextCommentary,
    message:
      events.length > 0 && hasTextCommentary
        ? null
        : 'Ball-by-ball commentary is currently unavailable.',
    events,
    lastSyncedAt: syncedAtIso,
  };
}
