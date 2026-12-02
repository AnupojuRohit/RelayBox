import crypto from 'node:crypto';
import { DeliveryStatus, type Prisma, type PrismaClient } from '@prisma/client';
import { generateWebhookSecret } from '../../lib/crypto.js';
import { NotFoundError } from '../../lib/errors.js';
import { validateDestinationUrlSyntax, type UrlSecurityOptions } from '../../lib/url-security.js';
import { resetCircuitBreaker } from '../deliveries/circuit-breaker.js';
import { sendWebhookHttpRequest } from '../deliveries/http-sender.js';
import {
  toPublicDestination,
  type CreateDestinationInput,
  type ListDestinationsQuery,
  type PublicDestination,
  type UpdateDestinationInput,
} from './destinations.schemas.js';

export interface DestinationsServiceDeps {
  prisma: PrismaClient;
  urlSecurity?: UrlSecurityOptions;
}

export interface CreatedDestinationResponse extends PublicDestination {
  secret: string;
}

export async function createDestination(
  deps: DestinationsServiceDeps,
  input: CreateDestinationInput,
): Promise<CreatedDestinationResponse> {
  const parsedUrl = validateDestinationUrlSyntax(input.url, deps.urlSecurity);
  const secret = generateWebhookSecret();

  const destination = await deps.prisma.destination.create({
    data: {
      name: input.name,
      url: parsedUrl.toString(),
      secret,
      isActive: input.isActive,
      rateLimitRequestsPerMinute: input.rateLimitRequestsPerMinute ?? null,
      ...(input.circuitFailureThreshold !== undefined
        ? { circuitFailureThreshold: input.circuitFailureThreshold }
        : {}),
      ...(input.circuitOpenDurationMs !== undefined
        ? { circuitOpenDurationMs: input.circuitOpenDurationMs }
        : {}),
      ...(input.circuitHalfOpenMaxProbes !== undefined
        ? { circuitHalfOpenMaxProbes: input.circuitHalfOpenMaxProbes }
        : {}),
      ...(input.circuitSuccessThreshold !== undefined
        ? { circuitSuccessThreshold: input.circuitSuccessThreshold }
        : {}),
    },
  });

  return {
    ...toPublicDestination(destination),
    secret: destination.secret,
  };
}

export async function listDestinations(
  deps: DestinationsServiceDeps,
  query: ListDestinationsQuery,
): Promise<{ items: PublicDestination[]; total: number; limit: number; offset: number }> {
  const where: Prisma.DestinationWhereInput = {
    deletedAt: null,
    ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
    ...(query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: 'insensitive' } },
            { url: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    deps.prisma.destination.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: query.limit,
      skip: query.offset,
    }),
    deps.prisma.destination.count({ where }),
  ]);

  return {
    items: rows.map(toPublicDestination),
    total,
    limit: query.limit,
    offset: query.offset,
  };
}

export async function getDestinationById(
  deps: DestinationsServiceDeps,
  id: string,
) {
  const destination = await deps.prisma.destination.findFirst({
    where: { id, deletedAt: null },
  });

  if (!destination) {
    throw new NotFoundError('Destination', id);
  }

  const [statusGroups, recentDeliveries] = await Promise.all([
    deps.prisma.delivery.groupBy({
      by: ['status'],
      where: { destinationId: id },
      _count: { _all: true },
    }),
    deps.prisma.delivery.findMany({
      where: { destinationId: id },
      orderBy: { createdAt: 'desc' },
      take: 10,
      include: {
        event: {
          select: { id: true, type: true, createdAt: true },
        },
      },
    }),
  ]);

  const stats = {
    total: 0,
    succeeded: 0,
    failed: 0,
    pending: 0,
    processing: 0,
  };

  for (const row of statusGroups) {
    stats.total += row._count._all;
    if (row.status === DeliveryStatus.SUCCEEDED) stats.succeeded = row._count._all;
    else if (row.status === DeliveryStatus.FAILED) stats.failed = row._count._all;
    else if (row.status === DeliveryStatus.PENDING) stats.pending = row._count._all;
    else if (row.status === DeliveryStatus.PROCESSING) stats.processing = row._count._all;
  }

  return {
    ...toPublicDestination(destination, stats.total),
    stats,
    recentDeliveries,
  };
}

export async function testDestination(
  deps: DestinationsServiceDeps,
  id: string,
  timeoutMs = 10_000,
) {
  const destination = await deps.prisma.destination.findFirst({
    where: { id, deletedAt: null },
  });

  if (!destination) {
    throw new NotFoundError('Destination', id);
  }

  const testId = `test_${crypto.randomBytes(8).toString('hex')}`;
  const result = await sendWebhookHttpRequest({
    deliveryId: testId,
    attemptNumber: 1,
    eventId: testId,
    eventType: 'relaybox.test',
    eventPayload: {
      test: true,
      destinationId: destination.id,
      message: 'RelayBox synthetic destination connectivity test (not persisted)',
      sentAt: new Date().toISOString(),
    },
    destinationUrl: destination.url,
    destinationSecret: destination.secret,
    timeoutMs,
    urlSecurity: deps.urlSecurity,
  });

  return {
    destinationId: destination.id,
    persisted: false,
    ok: result.ok,
    httpStatus: result.httpStatus,
    durationMs: result.durationMs,
    errorCode: result.errorCode,
    errorMessage: result.errorMessage,
    responseSnippet: result.responseSnippet,
  };
}

export async function updateDestination(
  deps: DestinationsServiceDeps,
  id: string,
  input: UpdateDestinationInput,
): Promise<PublicDestination> {
  const existing = await deps.prisma.destination.findFirst({
    where: { id, deletedAt: null },
  });

  if (!existing) {
    throw new NotFoundError('Destination', id);
  }

  const normalizedUrl =
    input.url !== undefined
      ? validateDestinationUrlSyntax(input.url, deps.urlSecurity).toString()
      : undefined;

  const updated = await deps.prisma.destination.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(normalizedUrl !== undefined ? { url: normalizedUrl } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      ...(input.rateLimitRequestsPerMinute !== undefined
        ? { rateLimitRequestsPerMinute: input.rateLimitRequestsPerMinute }
        : {}),
      ...(input.circuitFailureThreshold !== undefined
        ? { circuitFailureThreshold: input.circuitFailureThreshold }
        : {}),
      ...(input.circuitOpenDurationMs !== undefined
        ? { circuitOpenDurationMs: input.circuitOpenDurationMs }
        : {}),
      ...(input.circuitHalfOpenMaxProbes !== undefined
        ? { circuitHalfOpenMaxProbes: input.circuitHalfOpenMaxProbes }
        : {}),
      ...(input.circuitSuccessThreshold !== undefined
        ? { circuitSuccessThreshold: input.circuitSuccessThreshold }
        : {}),
    },
  });

  return toPublicDestination(updated);
}

export async function resetDestinationCircuit(
  deps: DestinationsServiceDeps,
  id: string,
): Promise<PublicDestination> {
  const existing = await deps.prisma.destination.findFirst({
    where: { id, deletedAt: null },
  });

  if (!existing) {
    throw new NotFoundError('Destination', id);
  }

  const updated = await resetCircuitBreaker(deps.prisma, id);
  return toPublicDestination(updated);
}

export async function deleteDestination(
  deps: DestinationsServiceDeps,
  id: string,
): Promise<{ id: string; deleted: true; deletedAt: Date }> {
  const existing = await deps.prisma.destination.findFirst({
    where: { id, deletedAt: null },
  });

  if (!existing) {
    throw new NotFoundError('Destination', id);
  }

  const now = new Date();
  await deps.prisma.destination.update({
    where: { id },
    data: {
      isActive: false,
      deletedAt: now,
    },
  });

  return {
    id,
    deleted: true,
    deletedAt: now,
  };
}
