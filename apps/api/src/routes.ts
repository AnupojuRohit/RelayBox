import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { PrismaClient } from '@prisma/client';
import { checkDatabaseConnection } from './db.js';
import type { UrlSecurityOptions } from './lib/url-security.js';
import { registerDeliveryRoutes } from './modules/deliveries/deliveries.routes.js';
import { registerDestinationRoutes } from './modules/destinations/destinations.routes.js';
import { registerEventRoutes } from './modules/events/events.routes.js';
import { registerMetricsRoutes } from './modules/metrics/metrics.routes.js';
import { registerApiKeyRoutes } from './modules/auth/api-keys.routes.js';
import { registerAuth } from './modules/auth/auth.js';

export interface RouteDeps {
  prisma: PrismaClient;
  urlSecurity?: UrlSecurityOptions;
  apiKeyPepper: string;
  testAuthBypass?: boolean;
  allowDevelopmentBootstrap?: boolean;
}

export async function registerRoutes(app: FastifyInstance, deps: RouteDeps): Promise<void> {
  const require = createRequire(import.meta.url);
  const swaggerDir = require('swagger-ui-dist').getAbsoluteFSPath() as string;
  const docsPath = [
    path.resolve(process.cwd(), 'docs/openapi.yaml'),
    path.resolve(process.cwd(), '../../docs/openapi.yaml'),
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../docs/openapi.yaml'),
  ].find((candidate) => fs.existsSync(candidate));
  app.get('/openapi.yaml', async (_request, reply) => {
    if (!docsPath) return reply.status(404).send({ error: 'OpenAPI contract is unavailable' });
    return reply.type('application/yaml; charset=utf-8').send(fs.readFileSync(docsPath, 'utf8'));
  });
  app.get('/docs-assets/:asset', async (request, reply) => {
    const { asset } = request.params as { asset: string };
    const allowed = new Set(['swagger-ui.css', 'swagger-ui-bundle.js', 'swagger-ui-standalone-preset.js']);
    if (!allowed.has(asset)) return reply.status(404).send({ error: 'Not found' });
    const type = asset.endsWith('.css') ? 'text/css' : 'application/javascript';
    return reply.type(type).send(fs.createReadStream(path.join(swaggerDir, asset)));
  });
  app.get('/docs', async (_request, reply) => reply.type('text/html; charset=utf-8').send(`<!doctype html><html><head><title>RelayBox API</title><link rel="stylesheet" href="/docs-assets/swagger-ui.css"></head><body><div id="swagger-ui"></div><script src="/docs-assets/swagger-ui-bundle.js"></script><script src="/docs-assets/swagger-ui-standalone-preset.js"></script><script>SwaggerUIBundle({url:'/openapi.yaml',dom_id:'#swagger-ui',presets:[SwaggerUIBundle.presets.apis,SwaggerUIStandalonePreset],layout:'StandaloneLayout',persistAuthorization:false})</script></body></html>`));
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

  const auth = deps.testAuthBypass
    ? { requireScope: () => async () => undefined }
    : registerAuth(app, { prisma: deps.prisma, pepper: deps.apiKeyPepper });
  await registerApiKeyRoutes(app, {
    prisma: deps.prisma,
    pepper: deps.apiKeyPepper,
    allowDevelopmentBootstrap: deps.allowDevelopmentBootstrap === true,
  });

  await registerDestinationRoutes(app, {
    prisma: deps.prisma,
    urlSecurity: deps.urlSecurity,
  }, auth);

  await registerEventRoutes(app, {
    prisma: deps.prisma,
  }, auth);

  await registerDeliveryRoutes(app, {
    prisma: deps.prisma,
  }, auth);

  await registerMetricsRoutes(app, {
    prisma: deps.prisma,
  }, auth);
}
