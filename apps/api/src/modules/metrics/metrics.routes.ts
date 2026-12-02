import type { FastifyInstance } from 'fastify';
import type { AuthContext } from '../auth/auth.js';
import { metricsQuerySchema } from './metrics.schemas.js';
import {
  getDashboardMetrics,
  getSystemHealth,
  type MetricsServiceDeps,
} from './metrics.service.js';

export async function registerMetricsRoutes(
  app: FastifyInstance,
  deps: MetricsServiceDeps,
  auth: AuthContext,
): Promise<void> {
  app.get('/metrics', { preHandler: auth.requireScope('operations:read') }, async (request, reply) => {
    const { window } = metricsQuerySchema.parse(request.query);
    const metrics = await getDashboardMetrics(deps, window);
    return reply.status(200).send(metrics);
  });

  app.get('/health/system', { preHandler: auth.requireScope('operations:read') }, async (_request, reply) => {
    const health = await getSystemHealth(deps);
    const httpStatus = health.database === 'disconnected' ? 503 : 200;
    return reply.status(httpStatus).send(health);
  });
}
