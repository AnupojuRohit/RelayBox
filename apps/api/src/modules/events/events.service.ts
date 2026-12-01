import { DeliveryStatus, Prisma, type PrismaClient } from '@prisma/client';
import { NotFoundError, ValidationError } from '../../lib/errors.js';
import type {
  IngestEventInput,
  ListEventsQuery,
  ReplayEventInput,
} from './events.schemas.js';

export interface EventsServiceDeps {
  prisma: PrismaClient;
}

export interface IngestEventResult {
  event: {
    id: string;
    type: string;
    payload: Prisma.JsonValue;
    idempotencyKey: string | null;
    createdAt: Date;
  };
  deliveriesCreated: number;
  deliveries: Array<{
    id: string;
    destinationId: string;
    status: string;
    attemptCount: number;
    maxAttempts: number;
    nextAttemptAt: Date;
    createdAt: Date;
  }>;
  deduplicated: boolean;
}

async function fetchExistingEventWithDeliveries(
  prisma: PrismaClient,
  idempotencyKey: string,
): Promise<IngestEventResult | null> {
  const existing = await prisma.event.findUnique({
    where: { idempotencyKey },
    include: {
      deliveries: {
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          destinationId: true,
          status: true,
          attemptCount: true,
          maxAttempts: true,
          nextAttemptAt: true,
          createdAt: true,
        },
      },
    },
  });

  if (!existing) {
    return null;
  }

  return {
    event: {
      id: existing.id,
      type: existing.type,
      payload: existing.payload,
      idempotencyKey: existing.idempotencyKey,
      createdAt: existing.createdAt,
    },
    deliveriesCreated: 0,
    deliveries: existing.deliveries,
    deduplicated: true,
  };
}

export async function ingestEvent(
  deps: EventsServiceDeps,
  input: IngestEventInput,
): Promise<IngestEventResult> {
  if (input.idempotencyKey) {
    const existing = await fetchExistingEventWithDeliveries(deps.prisma, input.idempotencyKey);
    if (existing) {
      return existing;
    }
  }

  try {
    return await deps.prisma.$transaction(async (tx) => {
      const event = await tx.event.create({
        data: {
          type: input.type,
          payload: input.payload as Prisma.InputJsonValue,
          idempotencyKey: input.idempotencyKey ?? null,
        },
      });

      const activeDestinations = await tx.destination.findMany({
        where: {
          isActive: true,
          deletedAt: null,
        },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      });

      if (activeDestinations.length === 0) {
        return {
          event,
          deliveriesCreated: 0,
          deliveries: [],
          deduplicated: false,
        };
      }

      await tx.delivery.createMany({
        data: activeDestinations.map((dest) => ({
          eventId: event.id,
          destinationId: dest.id,
          status: 'PENDING',
        })),
      });

      const deliveries = await tx.delivery.findMany({
        where: { eventId: event.id },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          destinationId: true,
          status: true,
          attemptCount: true,
          maxAttempts: true,
          nextAttemptAt: true,
          createdAt: true,
        },
      });

      return {
        event,
        deliveriesCreated: deliveries.length,
        deliveries,
        deduplicated: false,
      };
    });
  } catch (error) {
    // Handle concurrent duplicate submission racing on idempotency_key unique constraint
    if (
      input.idempotencyKey &&
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      const existing = await fetchExistingEventWithDeliveries(deps.prisma, input.idempotencyKey);
      if (existing) {
        return existing;
      }
    }
    throw error;
  }
}

export async function getEventById(deps: EventsServiceDeps, id: string) {
  const event = await deps.prisma.event.findUnique({
    where: { id },
    include: {
      deliveries: {
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          destinationId: true,
          status: true,
          attemptCount: true,
          maxAttempts: true,
          nextAttemptAt: true,
          lastHttpStatus: true,
          lastErrorCode: true,
          lastErrorMessage: true,
          completedAt: true,
          createdAt: true,
          updatedAt: true,
          destination: {
            select: {
              id: true,
              name: true,
              url: true,
              isActive: true,
              deletedAt: true,
            },
          },
        },
      },
    },
  });

  if (!event) {
    throw new NotFoundError('Event', id);
  }

  return event;
}

export async function listEvents(deps: EventsServiceDeps, query: ListEventsQuery) {
  const where: Prisma.EventWhereInput = {
    ...(query.eventId ? { id: { contains: query.eventId } } : {}),
    ...(query.type ? { type: { contains: query.type, mode: 'insensitive' } } : {}),
    ...(query.from || query.to
      ? {
          createdAt: {
            ...(query.from ? { gte: query.from } : {}),
            ...(query.to ? { lte: query.to } : {}),
          },
        }
      : {}),
    ...(query.status
      ? {
          deliveries: {
            some: { status: query.status },
          },
        }
      : {}),
  };

  const [events, total] = await Promise.all([
    deps.prisma.event.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: query.limit,
      skip: query.offset,
      include: {
        deliveries: {
          select: {
            status: true,
          },
        },
      },
    }),
    deps.prisma.event.count({ where }),
  ]);

  const items = events.map((ev) => {
    const summary = {
      total: ev.deliveries.length,
      succeeded: 0,
      failed: 0,
      pending: 0,
      processing: 0,
    };
    for (const d of ev.deliveries) {
      if (d.status === DeliveryStatus.SUCCEEDED) summary.succeeded += 1;
      else if (d.status === DeliveryStatus.FAILED) summary.failed += 1;
      else if (d.status === DeliveryStatus.PENDING) summary.pending += 1;
      else if (d.status === DeliveryStatus.PROCESSING) summary.processing += 1;
    }
    return {
      id: ev.id,
      type: ev.type,
      idempotencyKey: ev.idempotencyKey,
      createdAt: ev.createdAt,
      deliverySummary: summary,
    };
  });

  return {
    items,
    total,
    limit: query.limit,
    offset: query.offset,
  };
}

export async function replayEvent(
  deps: EventsServiceDeps,
  eventId: string,
  input: ReplayEventInput,
) {
  return deps.prisma.$transaction(async (tx) => {
    const event = await tx.event.findUnique({ where: { id: eventId } });
    if (!event) {
      throw new NotFoundError('Event', eventId);
    }

    const targetDestinations = await tx.destination.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        ...(input.destinationIds ? { id: { in: input.destinationIds } } : {}),
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });

    if (input.destinationIds && targetDestinations.length === 0) {
      throw new ValidationError(
        'None of the selected destinations are active and eligible for replay',
      );
    }

    if (targetDestinations.length === 0) {
      return {
        eventId: event.id,
        deliveriesCreated: 0,
        deliveries: [],
      };
    }

    const createdDeliveries = await Promise.all(
      targetDestinations.map((dest) =>
        tx.delivery.create({
          data: {
            eventId: event.id,
            destinationId: dest.id,
            status: DeliveryStatus.PENDING,
            isReplay: true,
          },
          select: {
            id: true,
            destinationId: true,
            status: true,
            attemptCount: true,
            maxAttempts: true,
            nextAttemptAt: true,
            isReplay: true,
            createdAt: true,
          },
        }),
      ),
    );

    return {
      eventId: event.id,
      deliveriesCreated: createdDeliveries.length,
      deliveries: createdDeliveries,
    };
  });
}
