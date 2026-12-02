import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { prisma as defaultPrisma } from './db.js';
import { env } from './env.js';
import { registerErrorHandler } from './lib/errors.js';
import type { UrlSecurityOptions } from './lib/url-security.js';
import { registerRoutes } from './routes.js';

export interface BuildAppOptions {
  prisma?: PrismaClient;
  logger?: boolean;
  urlSecurity?: UrlSecurityOptions;
  apiKeyPepper?: string;
  testAuthBypass?: boolean;
  allowDevelopmentBootstrap?: boolean;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: env.LOG_LEVEL,
            base: { service: 'relaybox-api' },
            serializers: {
              req(request) {
                return {
                  method: request.method,
                  url: request.url,
                  requestId: request.id,
                };
              },
            },
          },
  });

  app.addHook('onRequest', async (request, reply) => {
    const requestId =
      typeof request.headers['x-relaybox-request-id'] === 'string'
        ? request.headers['x-relaybox-request-id']
        : request.id;
    reply.header('x-relaybox-request-id', requestId);
  });

  const allowedOrigins = env.CORS_ORIGIN.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  await app.register(cors, {
    origin: allowedOrigins.length > 0 ? allowedOrigins : false,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  registerErrorHandler(app);

  const db = options.prisma ?? defaultPrisma;
  const urlSecurity = options.urlSecurity ?? {
    allowPrivateNetworks: env.ALLOW_PRIVATE_DESTINATIONS,
  };

  await registerRoutes(app, {
    prisma: db,
    urlSecurity,
    apiKeyPepper: options.apiKeyPepper ?? env.API_KEY_PEPPER ?? 'relaybox-local-development-pepper-change-before-production',
    testAuthBypass: options.testAuthBypass === true && env.NODE_ENV === 'test',
    allowDevelopmentBootstrap: env.NODE_ENV !== 'production' && (options.allowDevelopmentBootstrap ?? env.DEV_BOOTSTRAP_API_KEY),
  });

  return app;
}
