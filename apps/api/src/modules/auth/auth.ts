import crypto from 'node:crypto';
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/errors.js';

export const API_SCOPES = [
  'events:write', 'events:read', 'destinations:read', 'destinations:write',
  'deliveries:read', 'deliveries:write', 'operations:read', 'keys:read', 'keys:write',
] as const;
export type ApiScope = (typeof API_SCOPES)[number];
export interface AuthDeps { prisma: PrismaClient; pepper: string }
export interface AuthContext { requireScope: (scope: ApiScope) => preHandlerHookHandler }

export function makeApiKey(pepper: string) {
  const id = crypto.randomBytes(12).toString('hex');
  const secret = crypto.randomBytes(32).toString('base64url');
  const token = `rb_live_${id}_${secret}`;
  const prefix = `rb_live_${id}`;
  const secretHash = crypto.createHmac('sha256', pepper).update(token).digest('hex');
  return { token, prefix, secretHash };
}

export function registerAuth(app: FastifyInstance, deps: AuthDeps): AuthContext {
  const requireScope = (scope: ApiScope): preHandlerHookHandler => async (request) => {
    const header = request.headers.authorization;
    const match = typeof header === 'string' ? /^Bearer (rb_live_[a-f0-9]{24})_([A-Za-z0-9_-]{43})$/.exec(header) : null;
    if (!match) throw new AppError(401, 'UNAUTHORIZED', 'A valid RelayBox API key is required');
    const prefix = match[1]!;
    const row = await deps.prisma.apiKey.findUnique({ where: { prefix } });
    const candidate = crypto.createHmac('sha256', deps.pepper).update(`${match[1]}_${match[2]}`).digest();
    const stored = Buffer.from(row?.secretHash ?? '0'.repeat(64), 'hex');
    const valid = crypto.timingSafeEqual(candidate, stored);
    if (!row || row.revokedAt || !valid) throw new AppError(401, 'UNAUTHORIZED', 'A valid RelayBox API key is required');
    if (!row.scopes.includes(scope)) throw new AppError(403, 'FORBIDDEN', `API key requires ${scope} scope`);
    const updated = await deps.prisma.apiKey.updateMany({
      where: { id: row.id, secretHash: row.secretHash, revokedAt: null },
      data: { lastUsedAt: new Date() },
    });
    if (!updated.count) throw new AppError(401, 'UNAUTHORIZED', 'A valid RelayBox API key is required');
  };
  return { requireScope };
}
