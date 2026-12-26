import { prisma } from '../../config/database';
import type { FencingContext } from '../../utils/fencing';
import type { PredictionService } from './prediction.service';

export interface OverSettlementOutcome {
  settledCount: number;
  totalOverRuns: number;
  legalBallsInOver: number;
  skippedReason: 'incomplete_over' | 'no_balls' | null;
}

export async function settleCompletedOverFromPersistedBalls(
  predictionService: PredictionService,
  matchId: string,
  inningsNumber: number,
  overNumber: number,
  options: { allowPartialInningsEnd?: boolean; fencing?: FencingContext } = {}
): Promise<OverSettlementOutcome> {
  const balls = await prisma.ball.findMany({
    where: {
      matchId,
      overNumber,
      innings: {
        matchId,
        inningsNumber,
      },
    },
    select: {
      totalRuns: true,
      isLegal: true,
    },
  });

  if (balls.length === 0) {
    return {
      settledCount: 0,
      totalOverRuns: 0,
      legalBallsInOver: 0,
      skippedReason: 'no_balls',
    };
  }

  let totalOverRuns = 0;
  let legalBallsInOver = 0;
  for (const ball of balls) {
    totalOverRuns += ball.totalRuns;
    if (ball.isLegal) {
      legalBallsInOver += 1;
    }
  }

  if (legalBallsInOver < 6 && !options.allowPartialInningsEnd) {
    return {
      settledCount: 0,
      totalOverRuns,
      legalBallsInOver,
      skippedReason: 'incomplete_over',
    };
  }

  const settledCount = await predictionService.settleOver(
    matchId,
    inningsNumber,
    overNumber,
    totalOverRuns,
    options.fencing ? { fencing: options.fencing } : undefined
  );

  return {
    settledCount,
    totalOverRuns,
    legalBallsInOver,
    skippedReason: null,
  };
}
