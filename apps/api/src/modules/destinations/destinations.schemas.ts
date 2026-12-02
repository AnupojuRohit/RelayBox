import { z } from 'zod';
import type { CircuitState, Destination } from '@prisma/client';
import {
  computeDestinationHealth,
  type DestinationHealthStatus,
} from '../deliveries/circuit-breaker.js';

export const destinationIdParamSchema = z.object({
  id: z.string().min(1, 'Destination ID is required'),
});

export const createDestinationSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Destination name is required')
    .max(100, 'Destination name must be at most 100 characters'),
  url: z
    .string()
    .trim()
    .min(1, 'Destination URL is required')
    .max(2048, 'Destination URL must be at most 2048 characters'),
  isActive: z.boolean().optional().default(true),
  rateLimitRequestsPerMinute: z.number().int().min(1).max(6000).nullable().optional(),
  circuitFailureThreshold: z.number().int().min(1).max(100).optional(),
  circuitOpenDurationMs: z.number().int().min(1000).max(3600000).optional(),
  circuitHalfOpenMaxProbes: z.number().int().min(1).max(20).optional(),
  circuitSuccessThreshold: z.number().int().min(1).max(20).optional(),
});

export const updateDestinationSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Destination name must not be empty')
      .max(100, 'Destination name must be at most 100 characters')
      .optional(),
    url: z
      .string()
      .trim()
      .min(1, 'Destination URL must not be empty')
      .max(2048, 'Destination URL must be at most 2048 characters')
      .optional(),
    isActive: z.boolean().optional(),
    rateLimitRequestsPerMinute: z.number().int().min(1).max(6000).nullable().optional(),
    circuitFailureThreshold: z.number().int().min(1).max(100).optional(),
    circuitOpenDurationMs: z.number().int().min(1000).max(3600000).optional(),
    circuitHalfOpenMaxProbes: z.number().int().min(1).max(20).optional(),
    circuitSuccessThreshold: z.number().int().min(1).max(20).optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.url !== undefined ||
      data.isActive !== undefined ||
      data.rateLimitRequestsPerMinute !== undefined ||
      data.circuitFailureThreshold !== undefined ||
      data.circuitOpenDurationMs !== undefined ||
      data.circuitHalfOpenMaxProbes !== undefined ||
      data.circuitSuccessThreshold !== undefined,
    { message: 'At least one destination field must be provided' },
  );

export const listDestinationsQuerySchema = z.object({
  isActive: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  search: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type CreateDestinationInput = z.infer<typeof createDestinationSchema>;
export type UpdateDestinationInput = z.infer<typeof updateDestinationSchema>;
export type ListDestinationsQuery = z.infer<typeof listDestinationsQuerySchema>;

export interface PublicDestination {
  id: string;
  name: string;
  url: string;
  isActive: boolean;
  rateLimitRequestsPerMinute: number | null;
  rateLimitActive: boolean;
  health: DestinationHealthStatus;
  circuit: {
    state: CircuitState;
    failureThreshold: number;
    openDurationMs: number;
    halfOpenMaxProbes: number;
    successThreshold: number;
    consecutiveFailures: number;
    consecutiveSuccesses: number;
    openedAt: Date | null;
    openUntil: Date | null;
    lastFailureAt: Date | null;
    lastSuccessAt: Date | null;
  };
  createdAt: Date;
  updatedAt: Date;
}

export function toPublicDestination(
  destination: Destination,
  totalDeliveries = 0,
): PublicDestination {
  return {
    id: destination.id,
    name: destination.name,
    url: destination.url,
    isActive: destination.isActive,
    rateLimitRequestsPerMinute: destination.rateLimitRequestsPerMinute,
    rateLimitActive: destination.rateLimitRequestsPerMinute !== null,
    health: computeDestinationHealth(destination, totalDeliveries),
    circuit: {
      state: destination.circuitState,
      failureThreshold: destination.circuitFailureThreshold,
      openDurationMs: destination.circuitOpenDurationMs,
      halfOpenMaxProbes: destination.circuitHalfOpenMaxProbes,
      successThreshold: destination.circuitSuccessThreshold,
      consecutiveFailures: destination.circuitConsecutiveFailures,
      consecutiveSuccesses: destination.circuitConsecutiveSuccesses,
      openedAt: destination.circuitOpenedAt,
      openUntil: destination.circuitOpenUntil,
      lastFailureAt: destination.circuitLastFailureAt,
      lastSuccessAt: destination.circuitLastSuccessAt,
    },
    createdAt: destination.createdAt,
    updatedAt: destination.updatedAt,
  };
}
