import { DeliveryStatus, type Prisma, type PrismaClient } from '@prisma/client';
import { ConflictError, NotFoundError } from '../../lib/errors.js';
import type { ListDeliveriesQuery } from './deliveries.schemas.js';

export interface DeliveriesServiceDeps {
  prisma: PrismaClient;
}

const safeDestinationSelect = {
  id: true,
  name: true,
  url: true,
  isActive: true,
  deletedAt: true,
} as const;

export async function listDeliveries(
  deps: DeliveriesServiceDeps,
  query: ListDeliveriesQuery,
) {
  const where: Prisma.DeliveryWhereInput = {
    ...(query.status !== undefined ? { status: query.status } : {}),
    ...(query.eventId !== undefined ? { eventId: query.eventId } : {}),
    ...(query.destinationId !== undefined ? { destinationId: query.destinationId } : {}),
    ...(query.errorCode !== undefined ? { lastErrorCode: query.errorCode } : {}),
    ...(query.retryable === true
      ? { status: DeliveryStatus.FAILED }
      : query.retryable === false
        ? { status: { not: DeliveryStatus.FAILED } }
        : {}),
    ...(query.eventType
      ? {
          event: {
            type: { contains: query.eventType, mode: 'insensitive' },
          },
        }
      : {}),
    ...(query.from || query.to
      ? {
          createdAt: {
            ...(query.from ? { gte: query.from } : {}),
            ...(query.to ? { lte: query.to } : {}),
          },
        }
      : {}),
  };

  const [items, total] = await Promise.all([
    deps.prisma.delivery.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: query.limit,
      skip: query.offset,
      include: {
        event: {
          select: {
            id: true,
            type: true,
            createdAt: true,
          },
        },
        destination: {
          select: safeDestinationSelect,
        },
      },
    }),
    deps.prisma.delivery.count({ where }),
  ]);

  return {
    items,
    total,
    limit: query.limit,
    offset: query.offset,
  };
}

export async function getDeliveryById(deps: DeliveriesServiceDeps, id: string) {
  const delivery = await deps.prisma.delivery.findUnique({
    where: { id },
    include: {
      event: {
        select: {
          id: true,
          type: true,
          payload: true,
          idempotencyKey: true,
          createdAt: true,
        },
      },
      destination: {
        select: safeDestinationSelect,
      },
      attempts: {
        orderBy: { attemptNumber: 'asc' },
      },
    },
  });

  if (!delivery) {
    throw new NotFoundError('Delivery', id);
  }

  return delivery;
}

/**
 * Manually retries a FAILED delivery while preserving its existing ID and
 * all prior DeliveryAttempt records. Uses an atomic conditional update so
 * concurrent retry requests cannot race.
 */
export async function retryDelivery(deps: DeliveriesServiceDeps, id: string) {
  return deps.prisma.$transaction(async (tx) => {
    const existing = await tx.delivery.findUnique({
      where: { id },
      include: {
        destination: {
          select: { isActive: true, deletedAt: true },
        },
      },
    });

    if (!existing) {
      throw new NotFoundError('Delivery', id);
    }

    if (existing.status === DeliveryStatus.PROCESSING) {
      throw new ConflictError('Delivery is currently being processed by a worker');
    }
    if (existing.status === DeliveryStatus.PENDING) {
      throw new ConflictError('Delivery is already pending processing');
    }
    if (existing.status === DeliveryStatus.SUCCEEDED) {
      throw new ConflictError(
        'Cannot retry a delivery that already succeeded; use event replay instead',
      );
    }
    if (!existing.destination.isActive || existing.destination.deletedAt !== null) {
      throw new ConflictError(
        'Cannot retry delivery because its destination is inactive or deleted',
      );
    }

    const now = new Date();
    const nextMaxAttempts = Math.max(existing.maxAttempts, existing.attemptCount + 1);

    const updated = await tx.delivery.updateMany({
      where: {
        id,
        status: DeliveryStatus.FAILED,
      },
      data: {
        status: DeliveryStatus.PENDING,
        maxAttempts: nextMaxAttempts,
        nextAttemptAt: now,
        lockedAt: null,
        lockedBy: null,
        completedAt: null,
      },
    });

    if (updated.count === 0) {
      throw new ConflictError('Delivery state changed concurrently; retry aborted');
    }

    return tx.delivery.findUniqueOrThrow({
      where: { id },
      include: {
        event: {
          select: { id: true, type: true, createdAt: true },
        },
        destination: {
          select: safeDestinationSelect,
        },
      },
    });
  });
}
