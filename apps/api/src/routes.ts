import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { checkDatabaseConnection } from './db.js';
import type { UrlSecurityOptions } from './lib/url-security.js';
import { registerDeliveryRoutes } from './modules/deliveries/deliveries.routes.js';
import { registerDestinationRoutes } from './modules/destinations/destinations.routes.js';
import { registerEventRoutes } from './modules/events/events.routes.js';
import { registerMetricsRoutes } from './modules/metrics/metrics.routes.js';

export interface RouteDeps {
  prisma: PrismaClient;
  urlSecurity?: UrlSecurityOptions;
}

export async function registerRoutes(app: FastifyInstance, deps: RouteDeps): Promise<void> {
  app.get('/health', async () => {
    return {
      status: 'ok',
      service: 'relaybox-api',
    };
  });

  app.get('/health/db', async (_request, reply) => {
    try {
      await checkDatabaseConnection(deps.prisma);
      return reply.status(200).send({
        status: 'ok',
        database: 'connected',
      });
    } catch (error) {
      app.log.error({ err: error }, 'Database health check failed');
      return reply.status(503).send({
        status: 'error',
        database: 'disconnected',
        message: 'Database connectivity check failed',
      });
    }
  });

  await registerDestinationRoutes(app, {
    prisma: deps.prisma,
    urlSecurity: deps.urlSecurity,
  });

  await registerEventRoutes(app, {
    prisma: deps.prisma,
  });

  await registerDeliveryRoutes(app, {
    prisma: deps.prisma,
  });

  await registerMetricsRoutes(app, {
    prisma: deps.prisma,
  });
}
