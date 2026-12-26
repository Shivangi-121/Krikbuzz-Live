/**
 * Deterministic India vs England T20 Broadcast Demo Simulation.
 *
 * STRICT DATA INTEGRITY:
 * - Used ONLY inside the clearly labeled DEMO MODE broadcast view.
 * - Never mixed with real SportScore live match data.
 * - Every ball satisfies cricket scoring rules (WD/NB do not increment legalBalls;
 *   overs are formatted from integer legalBalls; totals always equal sum of deliveries).
 */

export type DemoExtraType = 'WIDE' | 'NO_BALL' | null;

export interface DemoBallScriptItem {
  batterRuns: number;
  extraRuns: number;
  extraType: DemoExtraType;
  isWicket: boolean;
  wicketText?: string;
  commentary: string;
  nextBatter?: string;
}

export interface DemoComputedBall {
  seq: number;
  overNumber: number;
  ballInOver: number;
  label: string;
  batterName: string;
  bowlerName: string;
  batterRuns: number;
  extraRuns: number;
  extraType: DemoExtraType;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketText?: string;
  commentary: string;
  isEndOfOver: boolean;
}

export interface DemoBatterState {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
}

export interface DemoBowlerState {
  name: string;
  legalBalls: number;
  runs: number;
  wickets: number;
}

export interface DemoOverSummary {
  overNumber: number; // 1-indexed display
  runs: number;
  wickets: number;
  cumulativeRuns: number;
}

export interface DemoBroadcastSnapshot {
  target: number;
  totalOvers: number;
  score: number;
  wickets: number;
  legalBalls: number;
  oversText: string;
  crr: string;
  rrr: string;
  projectedScore: number;
  winProbabilityBatting: number;
  striker: DemoBatterState;
  nonStriker: DemoBatterState;
  currentBowler: DemoBowlerState;
  partnershipRuns: number;
  partnershipBalls: number;
  balls: DemoComputedBall[];
  currentOverBalls: DemoComputedBall[];
  overSummaries: DemoOverSummary[];
  latestBall: DemoComputedBall | null;
  statusText: string;
  isFinished: boolean;
}

export const DEMO_TARGET = 186; // England posted 185/6 in 20 overs (simulated)
export const DEMO_TOTAL_OVERS = 20;

const INITIAL_STRIKER = 'Rohit Sharma';
const INITIAL_NON_STRIKER = 'Suryakumar Yadav';
const BOWLER_ROTATION = ['Jofra Archer', 'Mark Wood', 'Adil Rashid', 'Sam Curran'];

/**
 * 24-ball deterministic highlight sequence simulating a tense final chase
 * (India vs England T20 — starting at 152/3 after 16.0 overs chasing 186).
 */
export const DEMO_STARTING_STATE = {
  score: 152,
  wickets: 3,
  legalBalls: 96, // 16.0 overs
  priorOvers: [
    { overNumber: 1, runs: 8, wickets: 0, cumulativeRuns: 8 },
    { overNumber: 2, runs: 11, wickets: 0, cumulativeRuns: 19 },
    { overNumber: 3, runs: 6, wickets: 1, cumulativeRuns: 25 },
    { overNumber: 4, runs: 14, wickets: 0, cumulativeRuns: 39 },
    { overNumber: 5, runs: 9, wickets: 0, cumulativeRuns: 48 },
    { overNumber: 6, runs: 12, wickets: 0, cumulativeRuns: 60 },
    { overNumber: 7, runs: 7, wickets: 0, cumulativeRuns: 67 },
    { overNumber: 8, runs: 10, wickets: 1, cumulativeRuns: 77 },
    { overNumber: 9, runs: 8, wickets: 0, cumulativeRuns: 85 },
    { overNumber: 10, runs: 11, wickets: 0, cumulativeRuns: 96 },
    { overNumber: 11, runs: 9, wickets: 0, cumulativeRuns: 105 },
    { overNumber: 12, runs: 13, wickets: 0, cumulativeRuns: 118 },
    { overNumber: 13, runs: 7, wickets: 1, cumulativeRuns: 125 },
    { overNumber: 14, runs: 10, wickets: 0, cumulativeRuns: 135 },
    { overNumber: 15, runs: 9, wickets: 0, cumulativeRuns: 144 },
    { overNumber: 16, runs: 8, wickets: 0, cumulativeRuns: 152 },
  ] as DemoOverSummary[],
};

export const DEMO_BALL_SCRIPT: DemoBallScriptItem[] = [
  // Over 17 (Jofra Archer)
  {
    batterRuns: 1,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    commentary: 'Good length on off, tucked calmly into the mid-wicket gap for a sharp single.',
  },
  {
    batterRuns: 4,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    commentary: 'FOUR! Short and wide — whipped through extra cover with ferocious bat speed!',
  },
  {
    batterRuns: 0,
    extraRuns: 1,
    extraType: 'WIDE',
    isWicket: false,
    commentary: 'WIDE! Strays down the leg side under pressure. Extra ball and a bonus run for India.',
  },
  {
    batterRuns: 0,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    commentary: 'Seam-up back of a length, defended straight back down the pitch. Dot ball.',
  },
  {
    batterRuns: 6,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    commentary: 'SIX! Stand and deliver! Launched miles over long-on into the floodlit stands!',
  },
  {
    batterRuns: 2,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    commentary: 'Slower ball outside off, dragged wide of long-on and they hustle back for two.',
  },
  {
    batterRuns: 0,
    extraRuns: 0,
    extraType: null,
    isWicket: true,
    wicketText: 'c Buttler b Archer',
    nextBatter: 'Hardik Pandya',
    commentary: 'WICKET! Thick outside edge on the pull — Buttler dives cleanly to complete the catch!',
  },
  // Over 18 (Mark Wood)
  {
    batterRuns: 1,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    commentary: '148 km/h thunderbolt guided smoothly behind square for one to get off strike.',
  },
  {
    batterRuns: 4,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    commentary: 'FOUR! Hardik stands tall and punches a crackling drive straight past mid-off!',
  },
  {
    batterRuns: 1,
    extraRuns: 1,
    extraType: 'NO_BALL',
    isWicket: false,
    commentary: 'NO BALL! Wood oversteps! They take a single — free hit coming up next!',
  },
  {
    batterRuns: 6,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    commentary: 'SIX! Free hit punished! High and handsome over deep square leg!',
  },
  {
    batterRuns: 0,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    commentary: 'Fiery yorker on middle, jammed out solidly to cover. No run.',
  },
  {
    batterRuns: 2,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    commentary: 'Cleverly placed between deep mid-wicket and long-on for a hard-run brace.',
  },
  {
    batterRuns: 1,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    commentary: 'Spliced safely over backward point, single taken. Tension building!',
  },
  // Over 19 (Adil Rashid)
  {
    batterRuns: 4,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    commentary: 'FOUR! Inside-out lofted drive over extra cover, racing across the emerald turf!',
  },
  {
    batterRuns: 1,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    commentary: 'Googly picked late, nudged to deep point for one.',
  },
  {
    batterRuns: 6,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    commentary: 'SIX! Down the track and dispatched straight back over the sightscreen! What a blow!',
  },
  {
    batterRuns: 0,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    commentary: 'Tighter line on off, pushed back to the bowler. Dot ball.',
  },
  {
    batterRuns: 2,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    commentary: 'Swept firmly into the deep, superb running brings two more!',
  },
  {
    batterRuns: 1,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    commentary: 'Tapped to long-on for a single — the stadium erupts heading into the climax!',
  },
];

export function formatDemoOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function computeDemoSnapshot(stepsExecuted: number): DemoBroadcastSnapshot {
  const clampedSteps = Math.max(0, Math.min(stepsExecuted, DEMO_BALL_SCRIPT.length));

  let score = DEMO_STARTING_STATE.score;
  let wickets = DEMO_STARTING_STATE.wickets;
  let legalBalls = DEMO_STARTING_STATE.legalBalls;
  let partnershipRuns = 34;
  let partnershipBalls = 22;

  const battersMap = new Map<string, DemoBatterState>([
    [INITIAL_STRIKER, { name: INITIAL_STRIKER, runs: 54, balls: 32, fours: 5, sixes: 2 }],
    [INITIAL_NON_STRIKER, { name: INITIAL_NON_STRIKER, runs: 31, balls: 18, fours: 3, sixes: 1 }],
  ]);

  const bowlersMap = new Map<string, DemoBowlerState>([
    ['Jofra Archer', { name: 'Jofra Archer', legalBalls: 18, runs: 26, wickets: 1 }],
    ['Mark Wood', { name: 'Mark Wood', legalBalls: 18, runs: 29, wickets: 1 }],
    ['Adil Rashid', { name: 'Adil Rashid', legalBalls: 18, runs: 24, wickets: 1 }],
    ['Sam Curran', { name: 'Sam Curran', legalBalls: 18, runs: 28, wickets: 0 }],
  ]);

  let strikerName = INITIAL_STRIKER;
  let nonStrikerName = INITIAL_NON_STRIKER;

  const balls: DemoComputedBall[] = [];
  const overSummaries: DemoOverSummary[] = [...DEMO_STARTING_STATE.priorOvers];
  let currentOverRuns = 0;
  let currentOverWickets = 0;

  for (let i = 0; i < clampedSteps; i++) {
    const item = DEMO_BALL_SCRIPT[i];
    const isLegal = item.extraType === null;
    const overIdx = Math.floor(legalBalls / 6);
    const ballInOver = (legalBalls % 6) + 1;
    const bowlerName = BOWLER_ROTATION[overIdx % BOWLER_ROTATION.length];
    const bowler = bowlersMap.get(bowlerName)!;
    const striker = battersMap.get(strikerName)!;
    const totalRuns = item.batterRuns + item.extraRuns;

    score += totalRuns;
    currentOverRuns += totalRuns;
    bowler.runs += totalRuns;

    if (item.extraType !== 'WIDE') {
      striker.balls += 1;
      striker.runs += item.batterRuns;
      if (item.batterRuns === 4) striker.fours += 1;
      if (item.batterRuns === 6) striker.sixes += 1;
      partnershipBalls += 1;
    }
    partnershipRuns += totalRuns;

    if (isLegal) {
      legalBalls += 1;
      bowler.legalBalls += 1;
    }

    if (item.isWicket) {
      wickets += 1;
      currentOverWickets += 1;
      bowler.wickets += 1;
      partnershipRuns = 0;
      partnershipBalls = 0;
    }

    const isEndOfOver = isLegal && legalBalls % 6 === 0;
    const label = item.isWicket
      ? 'W'
      : item.extraType === 'WIDE'
      ? 'WD'
      : item.extraType === 'NO_BALL'
      ? 'NB'
      : String(item.batterRuns);

    balls.push({
      seq: i + 1,
      overNumber: overIdx,
      ballInOver,
      label,
      batterName: strikerName,
      bowlerName,
      batterRuns: item.batterRuns,
      extraRuns: item.extraRuns,
      extraType: item.extraType,
      totalRuns,
      isLegal,
      isWicket: item.isWicket,
      wicketText: item.wicketText,
      commentary: item.commentary,
      isEndOfOver,
    });

    if (item.isWicket && item.nextBatter) {
      if (!battersMap.has(item.nextBatter)) {
        battersMap.set(item.nextBatter, {
          name: item.nextBatter,
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
        });
      }
      strikerName = item.nextBatter;
    } else if (item.batterRuns % 2 === 1) {
      const temp = strikerName;
      strikerName = nonStrikerName;
      nonStrikerName = temp;
    }

    if (isEndOfOver) {
      overSummaries.push({
        overNumber: overIdx + 1,
        runs: currentOverRuns,
        wickets: currentOverWickets,
        cumulativeRuns: score,
      });
      currentOverRuns = 0;
      currentOverWickets = 0;
      // Rotate strike at end of over
      const temp = strikerName;
      strikerName = nonStrikerName;
      nonStrikerName = temp;
    }

    if (score >= DEMO_TARGET) {
      break;
    }
  }

  const remainingRuns = Math.max(0, DEMO_TARGET - score);
  const remainingBalls = Math.max(0, DEMO_TOTAL_OVERS * 6 - legalBalls);
  const crrNum = legalBalls > 0 ? (score / legalBalls) * 6 : 0;
  const rrrNum = remainingBalls > 0 ? (remainingRuns / remainingBalls) * 6 : 0;
  const projectedScore = Math.round(crrNum * DEMO_TOTAL_OVERS);

  // Simple deterministic demo win probability indicator (explicitly labeled as simulated demo model).
  const isWon = score >= DEMO_TARGET;
  const rawProb = isWon
    ? 100
    : Math.max(5, Math.min(96, Math.round(70 + (crrNum - rrrNum) * 9 - wickets * 4)));

  const currentOverIdx = Math.floor(Math.max(0, legalBalls - (balls.at(-1)?.isEndOfOver ? 1 : 0)) / 6);
  const currentOverBalls = balls.filter((b) => b.overNumber === currentOverIdx);
  const activeBowlerName = BOWLER_ROTATION[Math.floor(legalBalls / 6) % BOWLER_ROTATION.length];

  return {
    target: DEMO_TARGET,
    totalOvers: DEMO_TOTAL_OVERS,
    score,
    wickets,
    legalBalls,
    oversText: formatDemoOvers(legalBalls),
    crr: crrNum.toFixed(2),
    rrr: isWon ? '0.00' : rrrNum.toFixed(2),
    projectedScore,
    winProbabilityBatting: rawProb,
    striker: battersMap.get(strikerName)!,
    nonStriker: battersMap.get(nonStrikerName)!,
    currentBowler: bowlersMap.get(activeBowlerName)!,
    partnershipRuns,
    partnershipBalls,
    balls,
    currentOverBalls,
    overSummaries,
    latestBall: balls.at(-1) ?? null,
    statusText: isWon
      ? `India won by ${10 - wickets} wickets! (Simulated Demo Result)`
      : `India need ${remainingRuns} runs from ${remainingBalls} balls (Simulated Demo)`,
    isFinished: isWon || clampedSteps >= DEMO_BALL_SCRIPT.length,
  };
}
