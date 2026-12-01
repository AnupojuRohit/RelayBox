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

export type IngestEventInput = z.infer<typeof ingestEventSchema>;
