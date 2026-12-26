import type { DemoMatch } from '../types/match';

/**
 * Static placeholder match data for the Foundation Milestone UI preview.
 * Not connected to a live feed or simulator yet.
 */
export const DEMO_FEATURED_MATCH: DemoMatch = {
  id: 'demo-ind-aus-t20',
  series: 'Border-Gavaskar T20 Series · Match 3 (Demo)',
  format: 'T20I',
  venue: 'Melbourne Cricket Ground',
  statusText: 'India need 28 runs from 16 balls (Demo Preview)',
  requiredRate: '10.50',
  battingTeam: {
    code: 'IND',
    name: 'India',
    score: '164/4',
    overs: '17.2',
    runRate: '9.46',
    accentColor: '#10b981',
  },
  bowlingTeam: {
    code: 'AUS',
    name: 'Australia',
    score: '191/6',
    overs: '20.0',
    runRate: '9.55',
    accentColor: '#facc15',
  },
  recentBalls: ['1', '4', '0', '6', 'W', '2'],
  batters: [
    {
      name: 'Suryakumar Yadav',
      runs: 62,
      balls: 34,
      fours: 6,
      sixes: 3,
      strikeRate: '182.35',
      isStriker: true,
    },
    {
      name: 'Hardik Pandya',
      runs: 24,
      balls: 13,
      fours: 2,
      sixes: 2,
      strikeRate: '184.62',
    },
  ],
  bowler: {
    name: 'Mitchell Starc',
    overs: '3.2',
    maidens: 0,
    runs: 34,
    wickets: 2,
    economy: '10.20',
  },
};
