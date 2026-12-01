import { z } from 'zod';
import type { Destination } from '@prisma/client';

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
  })
  .refine(
    (data) => data.name !== undefined || data.url !== undefined || data.isActive !== undefined,
    { message: 'At least one field (name, url, isActive) must be provided' },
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
  createdAt: Date;
  updatedAt: Date;
}

export function toPublicDestination(destination: Destination): PublicDestination {
  return {
    id: destination.id,
    name: destination.name,
    url: destination.url,
    isActive: destination.isActive,
    createdAt: destination.createdAt,
    updatedAt: destination.updatedAt,
  };
}
