import type { PrismaClient } from '@prisma/client';
import { generateWebhookSecret } from '../../lib/crypto.js';
import { NotFoundError } from '../../lib/errors.js';
import { validateDestinationUrlSyntax, type UrlSecurityOptions } from '../../lib/url-security.js';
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
  const where = {
    deletedAt: null,
    ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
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
): Promise<PublicDestination> {
  const destination = await deps.prisma.destination.findFirst({
    where: { id, deletedAt: null },
  });

  if (!destination) {
    throw new NotFoundError('Destination', id);
  }

  return toPublicDestination(destination);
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
    },
  });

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
