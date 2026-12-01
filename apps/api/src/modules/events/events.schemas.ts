import { DeliveryStatus } from '@prisma/client';
import { z } from 'zod';

export const eventIdParamSchema = z.object({
  id: z.string().min(1, 'Event ID is required'),
});

export const ingestEventSchema = z.object({
  type: z
    .string()
    .trim()
    .min(1, 'Event type is required')
    .max(128, 'Event type must be at most 128 characters')
    .regex(
      /^[a-zA-Z0-9._:-]+$/,
      'Event type may only contain alphanumeric characters, dots, underscores, colons, and hyphens',
    ),
  payload: z.record(z.unknown(), {
    required_error: 'Event payload is required',
    invalid_type_error: 'Event payload must be a JSON object',
  }),
  idempotencyKey: z
    .string()
    .trim()
    .min(1, 'Idempotency key must not be empty')
    .max(255, 'Idempotency key must be at most 255 characters')
    .optional(),
});

export const listEventsQuerySchema = z.object({
  type: z.string().trim().min(1).optional(),
  eventId: z.string().trim().min(1).optional(),
  status: z.nativeEnum(DeliveryStatus).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const replayEventSchema = z.object({
  destinationIds: z.array(z.string().min(1)).min(1).max(100).optional(),
});

export type IngestEventInput = z.infer<typeof ingestEventSchema>;
export type ListEventsQuery = z.infer<typeof listEventsQuerySchema>;
export type ReplayEventInput = z.infer<typeof replayEventSchema>;
