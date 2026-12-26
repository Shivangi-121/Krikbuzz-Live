import type { Prisma } from '@prisma/client';

export interface FencingContext {
  fenceKey: string;
  epoch: number;
  ownerId: string;
}

/**
 * Thrown when PostgreSQL rejects an authoritative write from a stale leader
 * whose fencing epoch is lower than the highest accepted epoch, OR whose
 * ownerId does not match the persisted owner for an equal epoch.
 */
export class StaleLeaderError extends Error {
  public readonly fenceKey: string;
  public readonly incomingEpoch: number;
  public readonly currentEpoch: string;
  public readonly reason: 'epoch_stale' | 'owner_mismatch';

  constructor(
    fenceKey: string,
    incomingEpoch: number,
    currentEpoch: bigint,
    reason: 'epoch_stale' | 'owner_mismatch' = 'epoch_stale',
    detail?: string
  ) {
    super(
      detail ??
        (reason === 'owner_mismatch'
          ? `Leader owner mismatch at epoch ${incomingEpoch} for "${fenceKey}"`
          : `Stale leader epoch ${incomingEpoch} rejected for "${fenceKey}" (highest accepted=${currentEpoch.toString()})`)
    );
    this.name = 'StaleLeaderError';
    this.fenceKey = fenceKey;
    this.incomingEpoch = incomingEpoch;
    this.currentEpoch = currentEpoch.toString();
    this.reason = reason;
    Object.setPrototypeOf(this, StaleLeaderError.prototype);
  }
}

/**
 * Transactionally enforces a monotonic fencing token + owner identity inside PostgreSQL.
 *
 * Guarantees:
 * - Ensures the `leader_fences` row exists without lowering any existing epoch.
 * - Acquires a row-level `FOR UPDATE` lock to serialize concurrent leaders and transitions.
 * - Rejects any incoming epoch strictly lower than the persisted highest epoch.
 * - For equal epochs, verifies `ownerId` matches the persisted `ownerId` exactly.
 * - Advances the stored `(epoch, ownerId)` when a newer leader activates or writes.
 */
export async function assertAndAdvanceFence(
  tx: Prisma.TransactionClient,
  fencing: FencingContext
): Promise<void> {
  if (!Number.isInteger(fencing.epoch) || fencing.epoch <= 0) {
    throw new Error(`Invalid fencing epoch for "${fencing.fenceKey}": must be a positive integer`);
  }
  if (!fencing.ownerId || fencing.ownerId.trim().length === 0) {
    throw new Error(`Invalid fencing ownerId for "${fencing.fenceKey}": must be non-empty`);
  }

  await tx.$executeRaw`
    INSERT INTO "leader_fences" ("fenceKey", "epoch", "ownerId", "updatedAt")
    VALUES (${fencing.fenceKey}, 0, NULL, NOW())
    ON CONFLICT ("fenceKey") DO NOTHING
  `;

  const rows = await tx.$queryRaw<Array<{ epoch: bigint; ownerId: string | null }>>`
    SELECT "epoch", "ownerId"
    FROM "leader_fences"
    WHERE "fenceKey" = ${fencing.fenceKey}
    FOR UPDATE
  `;

  const currentEpoch = rows[0]?.epoch ?? 0n;
  const currentOwnerId = rows[0]?.ownerId ?? null;
  const incomingEpoch = BigInt(fencing.epoch);

  if (incomingEpoch < currentEpoch) {
    throw new StaleLeaderError(fencing.fenceKey, fencing.epoch, currentEpoch, 'epoch_stale');
  }

  if (incomingEpoch === currentEpoch) {
    if (currentOwnerId !== fencing.ownerId) {
      throw new StaleLeaderError(
        fencing.fenceKey,
        fencing.epoch,
        currentEpoch,
        'owner_mismatch',
        `Owner mismatch at epoch ${incomingEpoch} for "${fencing.fenceKey}" (incoming="${fencing.ownerId}", persisted="${currentOwnerId ?? 'null'}")`
      );
    }
    return;
  }

  // incomingEpoch > currentEpoch: atomically advance epoch and bind ownerId.
  await tx.$executeRaw`
    UPDATE "leader_fences"
    SET "epoch" = ${incomingEpoch},
        "ownerId" = ${fencing.ownerId},
        "updatedAt" = NOW()
    WHERE "fenceKey" = ${fencing.fenceKey}
  `;
}
