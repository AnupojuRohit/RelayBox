import { DeliveryStatus } from '@prisma/client';
import { z } from 'zod';

export const deliveryIdParamSchema = z.object({
  id: z.string().min(1, 'Delivery ID is required'),
});

export const listDeliveriesQuerySchema = z.object({
  status: z.nativeEnum(DeliveryStatus).optional(),
  eventId: z.string().min(1).optional(),
  destinationId: z.string().min(1).optional(),
  eventType: z.string().trim().min(1).optional(),
  errorCode: z.string().trim().min(1).optional(),
  retryable: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListDeliveriesQuery = z.infer<typeof listDeliveriesQuerySchema>;
