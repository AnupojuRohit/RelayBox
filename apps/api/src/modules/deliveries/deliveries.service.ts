import type { PrismaClient } from '@prisma/client';
import { NotFoundError } from '../../lib/errors.js';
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
  const where = {
    ...(query.status !== undefined ? { status: query.status } : {}),
    ...(query.eventId !== undefined ? { eventId: query.eventId } : {}),
    ...(query.destinationId !== undefined ? { destinationId: query.destinationId } : {}),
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
