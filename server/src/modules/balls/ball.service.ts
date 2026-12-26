import { MatchSource, MatchStatus, Prisma } from '@prisma/client';
import { prisma } from '../../config/database';
import { AppError } from '../../middleware/errorHandler';
import { assertAndAdvanceFence, type FencingContext } from '../../utils/fencing';
import { mapPrismaError } from '../../utils/prismaErrors';
import {
  applyDeliveryToInnings,
  DEFAULT_MAX_LEGAL_BALLS,
  type DeliveryOutcome,
} from './scoring.engine';

export const DEFAULT_DEMO_MATCH = {
  id: 'demo',
  title: 'India vs Australia – 3rd T20I (Demo)',
  teamA: 'India',
  teamB: 'Australia',
  venue: 'Melbourne Cricket Ground, Melbourne',
} as const;

/**
 * Idempotently ensures the always-live demo match and its initial innings exist.
 * Never resets live progress (status, currentInnings, score, or balls) on restart.
 */
export async function ensureDemoMatchExists(matchId: string = DEFAULT_DEMO_MATCH.id): Promise<void> {
  const match = await prisma.match.upsert({
    where: { id: matchId },
    create: {
      id: matchId,
      title: DEFAULT_DEMO_MATCH.title,
      teamA: DEFAULT_DEMO_MATCH.teamA,
      teamB: DEFAULT_DEMO_MATCH.teamB,
      venue: DEFAULT_DEMO_MATCH.venue,
      status: MatchStatus.LIVE,
      source: MatchSource.DEMO,
      currentInnings: 1,
    },
    update: {},
    select: { id: true, teamA: true, teamB: true },
  });

  await prisma.innings.upsert({
    where: {
      matchId_inningsNumber: {
        matchId: match.id,
        inningsNumber: 1,
      },
    },
    create: {
      matchId: match.id,
      inningsNumber: 1,
      battingTeam: match.teamA,
      bowlingTeam: match.teamB,
    },
    update: {},
  });
}

interface LockedMatchRow {
  id: string;
  status: MatchStatus;
  teamA: string;
  teamB: string;
  currentInnings: number;
}

export interface BallEventDTO {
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

export interface PersistedBallResult {
  ball: BallEventDTO;
  matchStatus: MatchStatus;
  innings: {
    inningsNumber: number;
    battingTeam: string;
    bowlingTeam: string;
    totalRuns: number;
    wickets: number;
    legalBalls: number;
    isCompleted: boolean;
  };
  isEndOfOver: boolean;
  isInningsCompleted: boolean;
}

export interface RecordBallOptions {
  maxLegalBalls?: number;
  /** Optional distributed fencing epoch enforced transactionally inside PostgreSQL. */
  fencing?: FencingContext;
  /**
   * When true (used for the always-live `demo` match), completing an even-numbered
   * innings automatically starts a new cycle (innings N+1) with strictly increasing
   * ball `seq` and zero deleted history.
   */
  cycleOnComplete?: boolean;
}

/**
 * Atomically generates and persists the next ball for a match.
 *
 * Concurrency & sequence safety:
 * - Acquires a row-level lock (`FOR UPDATE`) on the `matches` row inside the transaction.
 * - Reads `MAX(seq)` for that match while holding the lock, then writes `seq = max + 1`.
 * - Relies on the DB unique constraint `@@unique([matchId, seq])` as a hard backstop.
 * - Rolls back ball + innings + match updates together if anything fails (no partial state, no sequence gaps).
 */
export async function recordBallForMatch(
  matchId: string,
  chooseOutcome: () => DeliveryOutcome,
  options: RecordBallOptions = {}
): Promise<PersistedBallResult | null> {
  const maxLegalBalls = options.maxLegalBalls ?? DEFAULT_MAX_LEGAL_BALLS;
  const cycleOnComplete = options.cycleOnComplete ?? false;

  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    if (options.fencing) {
      await assertAndAdvanceFence(tx, options.fencing);
    }

    const lockedRows = await tx.$queryRaw<LockedMatchRow[]>`
      SELECT "id", "status", "teamA", "teamB", "currentInnings"
      FROM "matches"
      WHERE "id" = ${matchId}
      FOR UPDATE
    `;

    const match = lockedRows[0];
    if (!match) {
      return null;
    }

    if (match.status === MatchStatus.COMPLETED && !cycleOnComplete) {
      return null;
    }

    let activeInningsNumber = match.currentInnings;
    let currentInnings = await tx.innings.findUnique({
      where: {
        matchId_inningsNumber: {
          matchId: match.id,
          inningsNumber: activeInningsNumber,
        },
      },
    });

    if (!currentInnings) {
      throw new Error(
        `Active innings ${activeInningsNumber} not found for match "${match.id}"`
      );
    }

    // Handle transition between innings (odd -> even), completing the match,
    // or starting a new cycle (even -> next odd) when `cycleOnComplete` is true.
    if (currentInnings.isCompleted) {
      const isOddInnings = activeInningsNumber % 2 === 1;
      if (isOddInnings || cycleOnComplete) {
        const nextInningsNumber = activeInningsNumber + 1;
        const nextBattingTeam =
          nextInningsNumber % 2 === 1 ? match.teamA : match.teamB;
        const nextBowlingTeam =
          nextInningsNumber % 2 === 1 ? match.teamB : match.teamA;
        activeInningsNumber = nextInningsNumber;
        currentInnings = await tx.innings.upsert({
          where: {
            matchId_inningsNumber: {
              matchId: match.id,
              inningsNumber: nextInningsNumber,
            },
          },
          create: {
            matchId: match.id,
            inningsNumber: nextInningsNumber,
            battingTeam: nextBattingTeam,
            bowlingTeam: nextBowlingTeam,
          },
          update: {},
        });
      } else {
        await tx.match.update({
          where: { id: match.id },
          data: { status: MatchStatus.COMPLETED },
        });
        return null;
      }
    }

    const seqAggregate = await tx.ball.aggregate({
      where: { matchId: match.id },
      _max: { seq: true },
    });
    const nextSeq = (seqAggregate._max.seq ?? 0) + 1;

    const outcome = chooseOutcome();
    const scored = applyDeliveryToInnings(
      {
        totalRuns: currentInnings.totalRuns,
        wickets: currentInnings.wickets,
        legalBalls: currentInnings.legalBalls,
        isCompleted: currentInnings.isCompleted,
      },
      outcome,
      { maxLegalBalls }
    );

    const createdBall = await tx.ball.create({
      data: {
        matchId: match.id,
        inningsId: currentInnings.id,
        seq: nextSeq,
        overNumber: scored.ball.overNumber,
        ballInOver: scored.ball.ballInOver,
        batsmanRuns: scored.ball.batsmanRuns,
        extraRuns: scored.ball.extraRuns,
        totalRuns: scored.ball.totalRuns,
        extraType: scored.ball.extraType,
        isLegal: scored.ball.isLegal,
        isWicket: scored.ball.isWicket,
        wicketType: scored.ball.wicketType,
        commentary: scored.ball.commentary,
      },
    });

    const updatedInnings = await tx.innings.update({
      where: { id: currentInnings.id },
      data: {
        totalRuns: scored.nextInnings.totalRuns,
        wickets: scored.nextInnings.wickets,
        legalBalls: scored.nextInnings.legalBalls,
        isCompleted: scored.nextInnings.isCompleted,
      },
    });

    const isCycleFinalInnings = activeInningsNumber % 2 === 0;
    const nextMatchStatus =
      !cycleOnComplete && scored.nextInnings.isCompleted && isCycleFinalInnings
        ? MatchStatus.COMPLETED
        : MatchStatus.LIVE;

    if (match.status !== nextMatchStatus || match.currentInnings !== activeInningsNumber) {
      await tx.match.update({
        where: { id: match.id },
        data: {
          status: nextMatchStatus,
          currentInnings: activeInningsNumber,
        },
      });
    }

    return {
      ball: {
        seq: createdBall.seq,
        inningsNumber: activeInningsNumber,
        overNumber: createdBall.overNumber,
        ballInOver: createdBall.ballInOver,
        batsmanRuns: createdBall.batsmanRuns,
        extraRuns: createdBall.extraRuns,
        totalRuns: createdBall.totalRuns,
        extraType: createdBall.extraType,
        isLegal: createdBall.isLegal,
        isWicket: createdBall.isWicket,
        wicketType: createdBall.wicketType,
        commentary: createdBall.commentary,
      },
      matchStatus: nextMatchStatus,
      innings: {
        inningsNumber: updatedInnings.inningsNumber,
        battingTeam: updatedInnings.battingTeam,
        bowlingTeam: updatedInnings.bowlingTeam,
        totalRuns: updatedInnings.totalRuns,
        wickets: updatedInnings.wickets,
        legalBalls: updatedInnings.legalBalls,
        isCompleted: updatedInnings.isCompleted,
      },
      isEndOfOver: scored.isEndOfOver,
      isInningsCompleted: scored.nextInnings.isCompleted,
    };
  });
}

/**
 * Returns ball events for a match strictly after `since`, ordered by `seq` ascending.
 * Throws a 404 AppError if the match does not exist.
 */
export async function getBallsSince(
  matchId: string,
  since: number,
  limit: number
): Promise<BallEventDTO[]> {
  try {
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });

    if (!match) {
      throw new AppError(`Match not found: ${matchId}`, 404);
    }

    const rows = await prisma.ball.findMany({
      where: {
        matchId,
        seq: { gt: since },
      },
      orderBy: { seq: 'asc' },
      take: limit,
      select: {
        seq: true,
        overNumber: true,
        ballInOver: true,
        batsmanRuns: true,
        extraRuns: true,
        totalRuns: true,
        extraType: true,
        isLegal: true,
        isWicket: true,
        wicketType: true,
        commentary: true,
        innings: {
          select: { inningsNumber: true },
        },
      },
    });

    return rows.map((row) => ({
      seq: row.seq,
      inningsNumber: row.innings.inningsNumber,
      overNumber: row.overNumber,
      ballInOver: row.ballInOver,
      batsmanRuns: row.batsmanRuns,
      extraRuns: row.extraRuns,
      totalRuns: row.totalRuns,
      extraType: row.extraType,
      isLegal: row.isLegal,
      isWicket: row.isWicket,
      wicketType: row.wicketType,
      commentary: row.commentary,
    }));
  } catch (error) {
    throw mapPrismaError(error) ?? error;
  }
}
