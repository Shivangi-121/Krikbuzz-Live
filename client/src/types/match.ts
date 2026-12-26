export type MatchStatus = 'UPCOMING' | 'LIVE' | 'COMPLETED';

export interface MatchSummary {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  status: MatchStatus;
  venue: string;
  currentInnings: number;
  battingTeam: string;
  bowlingTeam: string;
  score: number;
  wickets: number;
  legalBalls: number;
  overs: string;
}

export interface MatchesResponse {
  matches: MatchSummary[];
}

export interface BallEvent {
  seq: number;
  inningsNumber: number;
  overNumber: number;
  ballInOver: number;
  batsmanRuns: number;
  extraRuns: number;
  totalRuns: number;
  extraType: string | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  commentary: string | null;
}

export interface BallsResponse {
  balls: BallEvent[];
}

// ─── Static layout preview types (not backed by API) ──────────

export interface TeamScore {
  code: string;
  name: string;
  score: string;
  overs: string;
  runRate: string;
  accentColor: string;
}

export interface BatterStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: string;
  isStriker?: boolean;
}

export interface BowlerStat {
  name: string;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  economy: string;
}

export interface DemoMatch {
  id: string;
  series: string;
  format: 'T20I' | 'ODI' | 'TEST';
  venue: string;
  statusText: string;
  battingTeam: TeamScore;
  bowlingTeam: TeamScore;
  recentBalls: string[];
  batters: BatterStat[];
  bowler: BowlerStat;
  requiredRate?: string;
}
