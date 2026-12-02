import { CircuitState, type Destination, type PrismaClient } from '@prisma/client';
import type { DeliveryErrorCode } from './retry-policy.js';

export type DestinationHealthStatus =
  | 'HEALTHY'
  | 'DEGRADED'
  | 'OPEN_CIRCUIT'
  | 'RECOVERING'
  | 'UNKNOWN';

/**
 * Only remote availability/transport failures count toward opening a destination's
 * circuit breaker. Local validation/SSRF errors and 4xx client errors do NOT prove
 * the remote endpoint is down. HTTP 429 indicates active throttling (handled by
 * retry backoff / rate limits) rather than outage.
 */
export function countsTowardCircuitBreaker(errorCode: DeliveryErrorCode): boolean {
  switch (errorCode) {
    case 'CONNECTION_ERROR':
    case 'DNS_ERROR':
    case 'TIMEOUT':
    case 'HTTP_5XX':
    case 'HTTP_408':
      return true;
    case 'HTTP_429':
    case 'HTTP_4XX':
    case 'HTTP_3XX':
    case 'SSRF_BLOCKED':
    case 'DESTINATION_INACTIVE':
    case 'UNEXPECTED_ERROR':
      return false;
  }
}

export function computeDestinationHealth(
  dest: Pick<
    Destination,
    'circuitState' | 'circuitConsecutiveFailures' | 'circuitLastSuccessAt'
  >,
  totalDeliveries: number,
): DestinationHealthStatus {
  if (dest.circuitState === CircuitState.OPEN) {
    return 'OPEN_CIRCUIT';
  }
  if (dest.circuitState === CircuitState.HALF_OPEN) {
    return 'RECOVERING';
  }
  if (dest.circuitConsecutiveFailures > 0) {
    return 'DEGRADED';
  }
  if (dest.circuitLastSuccessAt !== null || totalDeliveries > 0) {
    return 'HEALTHY';
  }
  return 'UNKNOWN';
}

export interface CircuitReservationResult {
  allowed: boolean;
  isProbe: boolean;
  circuitState: CircuitState;
  retryAt: Date | null;
}

/**
 * Atomically checks circuit breaker state and reserves a HALF_OPEN probe slot
 * when applicable using PostgreSQL `FOR UPDATE` row locking.
 * Also recovers expired HALF_OPEN probe reservations if a worker crashed mid-probe.
 */
export async function reserveCircuitBreakerSlot(
  prisma: PrismaClient,
  destinationId: string,
  leaseTimeoutMs: number,
): Promise<CircuitReservationResult> {
  const rows = await prisma.$queryRaw<
    Array<{
      allowed: boolean;
      is_probe: boolean;
      circuit_state: CircuitState;
      retry_at: Date | null;
    }>
  >`
    WITH dest AS (
      SELECT *
      FROM destinations
      WHERE id = ${destinationId}
      FOR UPDATE
    ),
    calc AS (
      SELECT
        d.*,
        CASE
          WHEN d.circuit_half_open_in_flight > 0
            AND d.circuit_half_open_probe_reserved_at IS NOT NULL
            AND d.circuit_half_open_probe_reserved_at < NOW() - (${leaseTimeoutMs} * INTERVAL '1 millisecond')
            THEN 0
          ELSE d.circuit_half_open_in_flight
        END AS effective_in_flight
      FROM dest d
    ),
    decision AS (
      SELECT
        c.id,
        CASE
          WHEN c.circuit_state = 'CLOSED'::"CircuitState" THEN true
          WHEN c.circuit_state = 'OPEN'::"CircuitState"
            AND (c.circuit_open_until IS NULL OR c.circuit_open_until <= NOW()) THEN true
          WHEN c.circuit_state = 'HALF_OPEN'::"CircuitState"
            AND c.effective_in_flight < c.circuit_half_open_max_probes THEN true
          ELSE false
        END AS allowed,
        CASE
          WHEN c.circuit_state = 'OPEN'::"CircuitState"
            AND (c.circuit_open_until IS NULL OR c.circuit_open_until <= NOW()) THEN true
          WHEN c.circuit_state = 'HALF_OPEN'::"CircuitState"
            AND c.effective_in_flight < c.circuit_half_open_max_probes THEN true
          ELSE false
        END AS is_probe,
        CASE
          WHEN c.circuit_state = 'OPEN'::"CircuitState"
            AND (c.circuit_open_until IS NULL OR c.circuit_open_until <= NOW())
            THEN 'HALF_OPEN'::"CircuitState"
          ELSE c.circuit_state
        END AS next_state,
        c.effective_in_flight,
        c.circuit_open_until
      FROM calc c
    )
    UPDATE destinations d
    SET
      circuit_state = dec.next_state,
      circuit_consecutive_successes = CASE
        WHEN d.circuit_state = 'OPEN'::"CircuitState" AND dec.next_state = 'HALF_OPEN'::"CircuitState"
          THEN 0
        ELSE d.circuit_consecutive_successes
      END,
      circuit_half_open_in_flight = CASE
        WHEN dec.is_probe THEN dec.effective_in_flight + 1
        WHEN d.circuit_state = 'HALF_OPEN'::"CircuitState" THEN dec.effective_in_flight
        ELSE d.circuit_half_open_in_flight
      END,
      circuit_half_open_probe_reserved_at = CASE
        WHEN dec.is_probe THEN NOW()
        ELSE d.circuit_half_open_probe_reserved_at
      END,
      updated_at = NOW()
    FROM decision dec
    WHERE d.id = dec.id
    RETURNING
      dec.allowed,
      dec.is_probe,
      d.circuit_state,
      CASE
        WHEN dec.allowed THEN NULL
        WHEN d.circuit_state = 'OPEN'::"CircuitState" THEN COALESCE(d.circuit_open_until, NOW() + INTERVAL '5 seconds')
        ELSE NOW() + INTERVAL '5 seconds'
      END AS retry_at
  `;

  const row = rows[0];
  if (!row) {
    return {
      allowed: true,
      isProbe: false,
      circuitState: CircuitState.CLOSED,
      retryAt: null,
    };
  }

  return {
    allowed: row.allowed,
    isProbe: row.is_probe,
    circuitState: row.circuit_state,
    retryAt: row.retry_at ? new Date(row.retry_at) : null,
  };
}

export async function recordCircuitBreakerSuccess(
  prisma: PrismaClient,
  destinationId: string,
  isProbe: boolean,
): Promise<{ circuitState: CircuitState; transitionedToClosed: boolean }> {
  const rows = await prisma.$queryRaw<
    Array<{
      prev_state: CircuitState;
      circuit_state: CircuitState;
    }>
  >`
    WITH dest AS (
      SELECT *
      FROM destinations
      WHERE id = ${destinationId}
      FOR UPDATE
    ),
    next_vals AS (
      SELECT
        d.id,
        d.circuit_state AS prev_state,
        CASE
          WHEN d.circuit_state = 'HALF_OPEN'::"CircuitState"
            AND (d.circuit_consecutive_successes + 1) >= d.circuit_success_threshold
            THEN 'CLOSED'::"CircuitState"
          ELSE d.circuit_state
        END AS next_state,
        CASE
          WHEN d.circuit_state = 'HALF_OPEN'::"CircuitState"
            AND (d.circuit_consecutive_successes + 1) >= d.circuit_success_threshold
            THEN 0
          WHEN d.circuit_state = 'HALF_OPEN'::"CircuitState"
            THEN d.circuit_consecutive_successes + 1
          ELSE 0
        END AS next_successes
      FROM dest d
    )
    UPDATE destinations d
    SET
      circuit_state = nv.next_state,
      circuit_consecutive_failures = CASE
        WHEN nv.next_state = 'CLOSED'::"CircuitState" THEN 0
        ELSE d.circuit_consecutive_failures
      END,
      circuit_consecutive_successes = nv.next_successes,
      circuit_half_open_in_flight = CASE
        WHEN nv.next_state = 'CLOSED'::"CircuitState" THEN 0
        WHEN ${isProbe} THEN GREATEST(0, d.circuit_half_open_in_flight - 1)
        ELSE d.circuit_half_open_in_flight
      END,
      circuit_half_open_probe_reserved_at = CASE
        WHEN nv.next_state = 'CLOSED'::"CircuitState" THEN NULL
        ELSE d.circuit_half_open_probe_reserved_at
      END,
      circuit_opened_at = CASE
        WHEN nv.next_state = 'CLOSED'::"CircuitState" THEN NULL
        ELSE d.circuit_opened_at
      END,
      circuit_open_until = CASE
        WHEN nv.next_state = 'CLOSED'::"CircuitState" THEN NULL
        ELSE d.circuit_open_until
      END,
      circuit_last_success_at = NOW(),
      updated_at = NOW()
    FROM next_vals nv
    WHERE d.id = nv.id
    RETURNING nv.prev_state, d.circuit_state
  `;

  const row = rows[0];
  if (!row) {
    return { circuitState: CircuitState.CLOSED, transitionedToClosed: false };
  }
  return {
    circuitState: row.circuit_state,
    transitionedToClosed:
      row.prev_state === CircuitState.HALF_OPEN &&
      row.circuit_state === CircuitState.CLOSED,
  };
}

export async function recordCircuitBreakerFailure(
  prisma: PrismaClient,
  destinationId: string,
  errorCode: DeliveryErrorCode,
  isProbe: boolean,
): Promise<{ circuitState: CircuitState; transitionedToOpen: boolean }> {
  const counts = countsTowardCircuitBreaker(errorCode);

  const rows = await prisma.$queryRaw<
    Array<{
      prev_state: CircuitState;
      circuit_state: CircuitState;
    }>
  >`
    WITH dest AS (
      SELECT *
      FROM destinations
      WHERE id = ${destinationId}
      FOR UPDATE
    ),
    next_vals AS (
      SELECT
        d.id,
        d.circuit_state AS prev_state,
        CASE
          WHEN NOT ${counts} THEN d.circuit_state
          WHEN d.circuit_state = 'HALF_OPEN'::"CircuitState" THEN 'OPEN'::"CircuitState"
          WHEN d.circuit_state = 'CLOSED'::"CircuitState"
            AND (d.circuit_consecutive_failures + 1) >= d.circuit_failure_threshold
            THEN 'OPEN'::"CircuitState"
          ELSE d.circuit_state
        END AS next_state,
        CASE
          WHEN NOT ${counts} THEN d.circuit_consecutive_failures
          ELSE d.circuit_consecutive_failures + 1
        END AS next_failures
      FROM dest d
    )
    UPDATE destinations d
    SET
      circuit_state = nv.next_state,
      circuit_consecutive_failures = nv.next_failures,
      circuit_consecutive_successes = CASE
        WHEN nv.next_state = 'OPEN'::"CircuitState" THEN 0
        ELSE d.circuit_consecutive_successes
      END,
      circuit_half_open_in_flight = CASE
        WHEN nv.next_state = 'OPEN'::"CircuitState" THEN 0
        WHEN ${isProbe} THEN GREATEST(0, d.circuit_half_open_in_flight - 1)
        ELSE d.circuit_half_open_in_flight
      END,
      circuit_half_open_probe_reserved_at = CASE
        WHEN nv.next_state = 'OPEN'::"CircuitState" THEN NULL
        ELSE d.circuit_half_open_probe_reserved_at
      END,
      circuit_opened_at = CASE
        WHEN nv.next_state = 'OPEN'::"CircuitState" AND nv.prev_state <> 'OPEN'::"CircuitState"
          THEN NOW()
        ELSE d.circuit_opened_at
      END,
      circuit_open_until = CASE
        WHEN nv.next_state = 'OPEN'::"CircuitState"
          THEN NOW() + (d.circuit_open_duration_ms * INTERVAL '1 millisecond')
        ELSE d.circuit_open_until
      END,
      circuit_last_failure_at = CASE
        WHEN ${counts} THEN NOW()
        ELSE d.circuit_last_failure_at
      END,
      updated_at = NOW()
    FROM next_vals nv
    WHERE d.id = nv.id
    RETURNING nv.prev_state, d.circuit_state
  `;

  const row = rows[0];
  if (!row) {
    return { circuitState: CircuitState.CLOSED, transitionedToOpen: false };
  }
  return {
    circuitState: row.circuit_state,
    transitionedToOpen:
      row.prev_state !== CircuitState.OPEN &&
      row.circuit_state === CircuitState.OPEN,
  };
}

export async function resetCircuitBreaker(
  prisma: PrismaClient,
  destinationId: string,
): Promise<Destination> {
  return prisma.$transaction(async (tx) => {
    const updated = await tx.destination.update({
      where: { id: destinationId },
      data: {
        circuitState: CircuitState.CLOSED,
        circuitConsecutiveFailures: 0,
        circuitConsecutiveSuccesses: 0,
        circuitHalfOpenInFlight: 0,
        circuitHalfOpenProbeReservedAt: null,
        circuitOpenedAt: null,
        circuitOpenUntil: null,
      },
    });

    // Make any future-scheduled PENDING deliveries due immediately if desired?
    // Only reset nextAttemptAt for deliveries that aren't in exponential backoff?
    // Leaving existing retry schedules intact preserves backoff; new/due deliveries run immediately.
    return updated;
  });
}

export async function releaseCircuitBreakerProbeSlot(
  prisma: PrismaClient,
  destinationId: string,
): Promise<void> {
  await prisma.$executeRaw`
    UPDATE destinations
    SET
      circuit_half_open_in_flight = GREATEST(0, circuit_half_open_in_flight - 1),
      updated_at = NOW()
    WHERE id = ${destinationId}
      AND circuit_state = 'HALF_OPEN'::"CircuitState"
  `;
}
