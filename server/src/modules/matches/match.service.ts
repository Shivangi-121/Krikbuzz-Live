import type { MatchStatus } from '@prisma/client';
import { prisma } from '../../config/database';
import { mapPrismaError } from '../../utils/prismaErrors';
import { formatOvers } from '../balls/scoring.engine';

export interface MatchSummaryDTO {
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

/**
 * Returns all matches enriched with their current innings score, wickets, and formatted overs.
 */
export async function listMatches(): Promise<MatchSummaryDTO[]> {
  let matches;
  try {
    matches = await prisma.match.findMany({
      orderBy: [{ createdAt: 'desc' }],
      select: {
        id: true,
        title: true,
        teamA: true,
        teamB: true,
        status: true,
        venue: true,
        currentInnings: true,
        innings: {
          orderBy: { inningsNumber: 'asc' },
          select: {
            inningsNumber: true,
            battingTeam: true,
            bowlingTeam: true,
            totalRuns: true,
            wickets: true,
            legalBalls: true,
          },
        },
      },
    });
  } catch (error) {
    throw mapPrismaError(error) ?? error;
  }

  return matches.map((match) => {
    const activeInnings =
      match.innings.find((item) => item.inningsNumber === match.currentInnings) ??
      match.innings[match.innings.length - 1];

    const legalBalls = activeInnings?.legalBalls ?? 0;

    return {
      id: match.id,
      title: match.title,
      teamA: match.teamA,
      teamB: match.teamB,
      status: match.status,
      venue: match.venue,
      currentInnings: match.currentInnings,
      battingTeam: activeInnings?.battingTeam ?? match.teamA,
      bowlingTeam: activeInnings?.bowlingTeam ?? match.teamB,
      score: activeInnings?.totalRuns ?? 0,
      wickets: activeInnings?.wickets ?? 0,
      legalBalls,
      overs: formatOvers(legalBalls),
    };
  });
}
