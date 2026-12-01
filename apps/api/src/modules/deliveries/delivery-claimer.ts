import type { Delivery, Destination, Event, PrismaClient } from '@prisma/client';

export interface ClaimedDelivery extends Delivery {
  event: Event;
  destination: Destination;
}

/**
 * Atomically claims up to `batchSize` eligible PENDING deliveries using
 * PostgreSQL `FOR UPDATE SKIP LOCKED` so concurrent workers never claim
 * or process the same delivery simultaneously.
 */
export async function claimPendingDeliveries(
  prisma: PrismaClient,
  workerId: string,
  batchSize: number,
): Promise<ClaimedDelivery[]> {
  const claimedRows = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH claimed AS (
      SELECT id
      FROM deliveries
      WHERE status = 'PENDING'::"DeliveryStatus"
        AND next_attempt_at <= NOW()
      ORDER BY next_attempt_at ASC
      LIMIT ${batchSize}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE deliveries d
    SET
      status = 'PROCESSING'::"DeliveryStatus",
      locked_at = NOW(),
      locked_by = ${workerId},
      updated_at = NOW()
    FROM claimed
    WHERE d.id = claimed.id
    RETURNING d.id
  `;

  if (claimedRows.length === 0) {
    return [];
  }

  const ids = claimedRows.map((r) => r.id);

  return prisma.delivery.findMany({
    where: { id: { in: ids } },
    include: {
      event: true,
      destination: true,
    },
    orderBy: { nextAttemptAt: 'asc' },
  });
}

/**
 * Recovers deliveries stuck in PROCESSING whose worker lease has expired
 * (e.g. due to a worker crash or process kill). Deliveries with remaining
 * attempts are transitioned back to PENDING; exhausted ones are marked FAILED.
 */
export async function recoverStaleDeliveries(
  prisma: PrismaClient,
  leaseTimeoutMs: number,
): Promise<number> {
  const count = await prisma.$executeRaw`
    UPDATE deliveries
    SET
      status = CASE
        WHEN attempt_count >= max_attempts THEN 'FAILED'::"DeliveryStatus"
        ELSE 'PENDING'::"DeliveryStatus"
      END,
      completed_at = CASE
        WHEN attempt_count >= max_attempts THEN NOW()
        ELSE completed_at
      END,
      next_attempt_at = CASE
        WHEN attempt_count >= max_attempts THEN next_attempt_at
        ELSE NOW()
      END,
      locked_at = NULL,
      locked_by = NULL,
      last_error_code = 'WORKER_LEASE_EXPIRED',
      last_error_message = 'Worker lease expired before completion; recovered',
      updated_at = NOW()
    WHERE status = 'PROCESSING'::"DeliveryStatus"
      AND locked_at < NOW() - (${leaseTimeoutMs} * INTERVAL '1 millisecond')
  `;

  return Number(count);
}
