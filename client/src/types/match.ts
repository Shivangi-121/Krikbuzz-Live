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
