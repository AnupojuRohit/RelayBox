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
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: env.LOG_LEVEL,
          },
  });

  registerErrorHandler(app);

  const db = options.prisma ?? defaultPrisma;

  await registerRoutes(app, {
    prisma: db,
    urlSecurity: options.urlSecurity,
  });

  return app;
}
