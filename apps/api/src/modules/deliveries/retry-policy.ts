import { DeliveryStatus } from '@prisma/client';

const ALLOWED_TRANSITIONS: Record<DeliveryStatus, ReadonlySet<DeliveryStatus>> = {
  PENDING: new Set([DeliveryStatus.PROCESSING]),
  PROCESSING: new Set([
    DeliveryStatus.SUCCEEDED,
    DeliveryStatus.PENDING,
    DeliveryStatus.FAILED,
  ]),
  SUCCEEDED: new Set(),
  FAILED: new Set(),
};

export function assertValidStatusTransition(
  from: DeliveryStatus,
  to: DeliveryStatus,
): void {
  if (!ALLOWED_TRANSITIONS[from].has(to)) {
    throw new Error(`Invalid delivery status transition from ${from} to ${to}`);
  }
}

export type DeliveryErrorCode =
  | 'HTTP_5XX'
  | 'HTTP_4XX'
  | 'HTTP_429'
  | 'HTTP_408'
  | 'HTTP_3XX'
  | 'TIMEOUT'
  | 'CONNECTION_ERROR'
  | 'DNS_ERROR'
  | 'SSRF_BLOCKED'
  | 'DESTINATION_INACTIVE'
  | 'UNEXPECTED_ERROR';

export function isRetryableOutcome(errorCode: DeliveryErrorCode): boolean {
  switch (errorCode) {
    case 'HTTP_5XX':
    case 'HTTP_429':
    case 'HTTP_408':
    case 'TIMEOUT':
    case 'CONNECTION_ERROR':
    case 'DNS_ERROR':
    case 'UNEXPECTED_ERROR':
      return true;
    case 'HTTP_4XX':
    case 'HTTP_3XX':
    case 'SSRF_BLOCKED':
    case 'DESTINATION_INACTIVE':
      return false;
  }
}

export function classifyHttpStatus(status: number): DeliveryErrorCode | null {
  if (status >= 200 && status < 300) {
    return null;
  }
  if (status >= 300 && status < 400) {
    return 'HTTP_3XX';
  }
  if (status === 408) {
    return 'HTTP_408';
  }
  if (status === 429) {
    return 'HTTP_429';
  }
  if (status >= 400 && status < 500) {
    return 'HTTP_4XX';
  }
  return 'HTTP_5XX';
}

export function computeBackoffDelayMs(
  attemptNumber: number,
  baseDelayMs: number,
  maxDelayMs = 3_600_000,
): number {
  const exponent = Math.max(0, attemptNumber - 1);
  const raw = baseDelayMs * Math.pow(2, exponent);
  return Math.min(raw, maxDelayMs);
}
