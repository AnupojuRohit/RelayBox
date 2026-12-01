import { z } from 'zod';

export const metricsQuerySchema = z.object({
  window: z.enum(['1h', '24h', '7d']).default('24h'),
});

export type MetricsWindow = z.infer<typeof metricsQuerySchema>['window'];
