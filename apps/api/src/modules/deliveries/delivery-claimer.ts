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
  leaseTimeoutMs = 30000,
): Promise<ClaimedDelivery[]> {
  const claimedRows = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH ranked AS (
      SELECT
        d.id,
        ROW_NUMBER() OVER (PARTITION BY d.destination_id ORDER BY d.next_attempt_at ASC) AS rn,
        d.next_attempt_at
      FROM deliveries d
      JOIN destinations dest ON dest.id = d.destination_id
      WHERE d.status = 'PENDING'::"DeliveryStatus"
        AND d.next_attempt_at <= NOW()
        AND (
          dest.circuit_state = 'CLOSED'::"CircuitState"
          OR (
            dest.circuit_state = 'OPEN'::"CircuitState"
            AND (dest.circuit_open_until IS NULL OR dest.circuit_open_until <= NOW())
          )
          OR (
            dest.circuit_state = 'HALF_OPEN'::"CircuitState"
            AND (
              dest.circuit_half_open_in_flight < dest.circuit_half_open_max_probes
              OR (
                dest.circuit_half_open_probe_reserved_at IS NOT NULL
                AND dest.circuit_half_open_probe_reserved_at < NOW() - (${leaseTimeoutMs} * INTERVAL '1 millisecond')
              )
            )
          )
        )
    ),
    claimed AS (
      SELECT d.id
      FROM deliveries d
      JOIN ranked r ON r.id = d.id
      WHERE d.status = 'PENDING'::"DeliveryStatus"
        AND d.next_attempt_at <= NOW()
      ORDER BY r.rn ASC, r.next_attempt_at ASC
      LIMIT ${batchSize}
      FOR UPDATE OF d SKIP LOCKED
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

  const deliveries = await prisma.delivery.findMany({
    where: { id: { in: ids } },
    include: {
      event: true,
      destination: true,
    },
    orderBy: { nextAttemptAt: 'asc' },
  });

  const buckets = new Map<string, ClaimedDelivery[]>();
  for (const delivery of deliveries) {
    const bucket = buckets.get(delivery.destinationId) ?? [];
    bucket.push(delivery);
    buckets.set(delivery.destinationId, bucket);
  }

  const fairQueue: ClaimedDelivery[] = [];
  while (fairQueue.length < deliveries.length) {
    for (const bucket of buckets.values()) {
      const delivery = bucket.shift();
      if (delivery) fairQueue.push(delivery);
    }
  }
  return fairQueue;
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

export async function reserveDestinationRateLimit(
  prisma: PrismaClient,
  destinationId: string,
): Promise<{ allowed: boolean; retryAt: Date | null }> {
  const rows = await prisma.$queryRaw<Array<{ id: string; allowed: boolean; retry_at: Date }>>`
    WITH destination AS (
      SELECT *
      FROM destinations
      WHERE id = ${destinationId}
      FOR UPDATE
    ),
    state AS (
      SELECT
        d.*,
        CASE
          WHEN d.rate_limit_requests_per_minute IS NULL THEN true
          WHEN d.rate_limit_window_started_at IS NULL
            OR d.rate_limit_window_started_at <= NOW() - INTERVAL '1 minute'
            THEN true
          WHEN d.rate_limit_requests_in_window < d.rate_limit_requests_per_minute
            THEN true
          ELSE false
        END AS allowed
      FROM destination d
    )
    UPDATE destinations d
    SET
      rate_limit_window_started_at = CASE
        WHEN d.rate_limit_requests_per_minute IS NULL THEN d.rate_limit_window_started_at
        WHEN d.rate_limit_window_started_at IS NULL
          OR d.rate_limit_window_started_at <= NOW() - INTERVAL '1 minute'
          THEN NOW()
        ELSE d.rate_limit_window_started_at
      END,
      rate_limit_requests_in_window = CASE
        WHEN d.rate_limit_requests_per_minute IS NULL THEN d.rate_limit_requests_in_window
        WHEN d.rate_limit_window_started_at IS NULL
          OR d.rate_limit_window_started_at <= NOW() - INTERVAL '1 minute'
          THEN 1
        WHEN d.rate_limit_requests_in_window < d.rate_limit_requests_per_minute
          THEN d.rate_limit_requests_in_window + 1
        ELSE d.rate_limit_requests_in_window
      END,
      updated_at = NOW()
    FROM state s
    WHERE d.id = s.id
    RETURNING d.id, s.allowed AS allowed,
      CASE
        WHEN s.allowed THEN NOW()
        ELSE COALESCE(d.rate_limit_window_started_at, NOW()) + INTERVAL '1 minute'
      END AS retry_at
  `;

  const row = rows[0];
  if (!row) return { allowed: true, retryAt: null };
  return {
    allowed: row.allowed,
    retryAt: row.allowed ? null : new Date(row.retry_at),
  };
}
