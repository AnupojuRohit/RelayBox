import type { FastifyInstance } from 'fastify';
import crypto from 'node:crypto';
import { env } from '../../env.js';
import { z } from 'zod';
import { AppError } from '../../lib/errors.js';
import { API_SCOPES, makeApiKey, type AuthDeps } from './auth.js';

interface ApiKeyRouteDeps extends AuthDeps { allowDevelopmentBootstrap: boolean }

const createSchema = z.object({ name: z.string().trim().min(1).max(100), scopes: z.array(z.enum(API_SCOPES)).min(1).max(API_SCOPES.length) });

export async function registerApiKeyRoutes(app: FastifyInstance, deps: ApiKeyRouteDeps): Promise<void> {
  if (env.NODE_ENV !== 'production' && deps.allowDevelopmentBootstrap) {
    app.post('/api-keys/bootstrap', async (request, reply) => {
      const input = createSchema.parse(request.body);
      const generated = makeApiKey(deps.pepper);
      let row;
      try {
        row = await deps.prisma.$transaction(async (tx) => {
        const existing = await tx.apiKey.count();
        if (existing) throw new AppError(409, 'BOOTSTRAP_CLOSED', 'A key already exists; use an authorized key to manage credentials');
        return tx.apiKey.create({ data: { name: input.name, prefix: generated.prefix, secretHash: generated.secretHash, scopes: [...new Set(input.scopes)] } });
        }, { isolationLevel: 'Serializable' });
      } catch (error) {
        if (error instanceof AppError) throw error;
        const existing = await deps.prisma.apiKey.count();
        if (existing) throw new AppError(409, 'BOOTSTRAP_CLOSED', 'A key already exists; use an authorized key to manage credentials');
        throw error;
      }
      return reply.status(201).send({ id: row.id, name: row.name, prefix: row.prefix, scopes: row.scopes, createdAt: row.createdAt, secret: generated.token });
    });
  }
  app.post('/api-keys', { preHandler: async (request) => {
    const auth = await authorizeKeyManagement(request, deps);
    if (!auth) throw new AppError(401, 'UNAUTHORIZED', 'A valid RelayBox API key is required');
    if (!auth.scopes.includes('keys:write')) throw new AppError(403, 'FORBIDDEN', 'API key requires keys:write scope');
  } }, async (request, reply) => {
    const input = createSchema.parse(request.body);
    const generated = makeApiKey(deps.pepper);
    const row = await deps.prisma.apiKey.create({ data: { name: input.name, prefix: generated.prefix, secretHash: generated.secretHash, scopes: [...new Set(input.scopes)] } });
    return reply.status(201).send({ id: row.id, name: row.name, prefix: row.prefix, scopes: row.scopes, createdAt: row.createdAt, secret: generated.token });
  });
  app.get('/api-keys', { preHandler: async (request) => {
    const auth = await authorizeKeyManagement(request, deps);
    if (!auth) throw new AppError(401, 'UNAUTHORIZED', 'A valid RelayBox API key is required');
    if (!auth.scopes.includes('keys:read')) throw new AppError(403, 'FORBIDDEN', 'API key requires keys:read scope');
  } }, async (_request, reply) => {
    const items = await deps.prisma.apiKey.findMany({ orderBy: { createdAt: 'desc' }, select: { id: true, name: true, prefix: true, scopes: true, createdAt: true, lastUsedAt: true, revokedAt: true } });
    return reply.send({ items });
  });
  app.delete('/api-keys/:id', { preHandler: async (request) => {
    const auth = await authorizeKeyManagement(request, deps);
    if (!auth) throw new AppError(401, 'UNAUTHORIZED', 'A valid RelayBox API key is required');
    if (!auth.scopes.includes('keys:write')) throw new AppError(403, 'FORBIDDEN', 'API key requires keys:write scope');
  } }, async (request, reply) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
    const result = await deps.prisma.apiKey.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!result.count) throw new AppError(404, 'NOT_FOUND', 'Active API key was not found');
    return reply.send({ id, revoked: true });
  });
}

async function authorizeKeyManagement(request: import('fastify').FastifyRequest, deps: AuthDeps) {
  const header = request.headers.authorization;
  const match = typeof header === 'string' ? /^Bearer (rb_live_[a-f0-9]{24})_([A-Za-z0-9_-]{43})$/.exec(header) : null;
  if (!match) return null;
  const prefix = match[1]!;
  const row = await deps.prisma.apiKey.findUnique({ where: { prefix } });
  const candidate = crypto.createHmac('sha256', deps.pepper).update(`${match[1]}_${match[2]}`).digest();
  const stored = Buffer.from(row?.secretHash ?? '0'.repeat(64), 'hex');
  if (!row || row.revokedAt || !crypto.timingSafeEqual(candidate, stored)) return null;
  const updated = await deps.prisma.apiKey.updateMany({ where: { id: row.id, secretHash: row.secretHash, revokedAt: null }, data: { lastUsedAt: new Date() } });
  if (!updated.count) return null;
  return { scopes: row.scopes };
}
