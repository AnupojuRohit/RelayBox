import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db.js';
import { makeApiKey } from '../src/modules/auth/auth.js';
import { RelayBox, RelayBoxError } from '../../../packages/sdk/src/index.js';
import { createServer } from 'node:http';
import { resetDomainTables } from './helpers.js';

const pepper = 'test-api-key-pepper-that-is-long-enough';
describe('API key authentication and scopes', () => {
  let app: FastifyInstance;
  let token: string;
  let keyId: string;
  beforeAll(async () => { app = await buildApp({ logger: false, apiKeyPepper: pepper, allowDevelopmentBootstrap: true }); });
  beforeEach(async () => {
    await resetDomainTables(prisma);
    const generated = makeApiKey(pepper);
    token = generated.token;
    const row = await prisma.apiKey.create({ data: { name: 'test', prefix: generated.prefix, secretHash: generated.secretHash, scopes: ['events:write', 'keys:read', 'keys:write'] } });
    keyId = row.id;
  });
  afterAll(async () => { await prisma.apiKey.deleteMany(); await app.close(); });

  it('rejects missing, malformed, invalid, and revoked keys', async () => {
    expect((await app.inject({ method: 'GET', url: '/events' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/events', headers: { authorization: 'Bearer malformed' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/events', headers: { authorization: `Bearer ${token.slice(0, -1)}x` } })).statusCode).toBe(401);
    const unknown = makeApiKey(pepper).token;
    expect((await app.inject({ method: 'GET', url: '/events', headers: { authorization: `Bearer ${unknown}` } })).statusCode).toBe(401);
    await prisma.apiKey.update({ where: { id: keyId }, data: { revokedAt: new Date() } });
    expect((await app.inject({ method: 'POST', url: '/events', headers: { authorization: `Bearer ${token}` }, payload: { type: 'test.event', payload: {} } })).statusCode).toBe(401);
  });

  it('enforces scopes, updates last-used metadata, and never returns stored hashes', async () => {
    const unauthorized = await app.inject({ method: 'GET', url: '/events', headers: { authorization: `Bearer ${token}` } });
    expect(unauthorized.statusCode).toBe(403);
    const accepted = await app.inject({ method: 'POST', url: '/events', headers: { authorization: `Bearer ${token}` }, payload: { type: 'test.event', payload: {} } });
    expect(accepted.statusCode).toBe(202);
    const listed = await app.inject({ method: 'GET', url: '/api-keys', headers: { authorization: `Bearer ${token}` } });
    expect(listed.statusCode).toBe(200);
    expect(JSON.stringify(listed.json())).not.toContain('secretHash');
    expect(JSON.stringify(listed.json())).not.toContain(token);
    expect((await prisma.apiKey.findUniqueOrThrow({ where: { id: keyId } })).lastUsedAt).toBeInstanceOf(Date);
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
  });

  it('returns a new secret once and revokes credentials atomically', async () => {
    const created = await app.inject({ method: 'POST', url: '/api-keys', headers: { authorization: `Bearer ${token}` }, payload: { name: 'new key', scopes: ['events:write'] } });
    expect(created.statusCode).toBe(201);
    expect(created.json().secret).toMatch(/^rb_live_/);
    const createdId = created.json().id as string;
    expect(JSON.stringify(await prisma.apiKey.findUniqueOrThrow({ where: { id: createdId } }))).not.toContain(created.json().secret);
    expect((await app.inject({ method: 'DELETE', url: `/api-keys/${createdId}`, headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/events', headers: { authorization: `Bearer ${created.json().secret}` }, payload: { type: 'test.event', payload: {} } })).statusCode).toBe(401);
  });

  it('shares credentials across API instances and closes bootstrap after the first key', async () => {
    const secondApp = await buildApp({ logger: false, apiKeyPepper: pepper });
    try {
      const shared = await secondApp.inject({ method: 'POST', url: '/events', headers: { authorization: `Bearer ${token}` }, payload: { type: 'cross.process', payload: {} } });
      expect(shared.statusCode).toBe(202);
      const bootstrap = await app.inject({ method: 'POST', url: '/api-keys/bootstrap', payload: { name: 'extra', scopes: ['events:write'] } });
      expect(bootstrap.statusCode).toBe(409);
    } finally { await secondApp.close(); }
  });

  it('allows exactly one explicitly enabled local bootstrap key', async () => {
    await prisma.apiKey.deleteMany();
    const first = await app.inject({ method: 'POST', url: '/api-keys/bootstrap', payload: { name: 'bootstrap', scopes: ['events:write', 'keys:read', 'keys:write'] } });
    expect(first.statusCode).toBe(201);
    expect(first.json().secret).toMatch(/^rb_live_/);
    const second = await app.inject({ method: 'POST', url: '/api-keys/bootstrap', payload: { name: 'second', scopes: ['events:write'] } });
    expect(second.statusCode).toBe(409);
  });

  it('submits and inspects a persisted event through the TypeScript SDK over HTTP', async () => {
    await prisma.apiKey.update({ where: { id: keyId }, data: { scopes: ['events:write','events:read','destinations:read','destinations:write','deliveries:read','keys:read','keys:write'] } });
    const destination = await app.inject({ method: 'POST', url: '/destinations', headers: { authorization: `Bearer ${token}` }, payload: { name: 'SDK target', url: 'https://example.invalid/webhook' } });
    expect(destination.statusCode).toBe(201);
    const baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const client = new RelayBox({ apiKey: token, baseUrl });
      const result = await client.events.create({ type: 'sdk.integration', payload: { orderId: 'ord-sdk-1' } }, { idempotencyKey: 'sdk-integration-1' });
      expect(result.deduplicated).toBe(false);
      expect((await client.events.create({ type: 'sdk.integration', payload: { orderId: 'ord-sdk-1' } }, { idempotencyKey: 'sdk-integration-1' })).deduplicated).toBe(true);
      expect((await client.events.get(result.event.id)).type).toBe('sdk.integration');
      expect((await client.events.list()).items.length).toBeGreaterThan(0);
      expect((await client.destinations.list()).items.length).toBeGreaterThan(0);
      expect(result.deliveriesCreated).toBe(1);
      expect((await client.deliveries.get(result.deliveries[0]!.id)).id).toBe(result.deliveries[0]!.id);
      const invalid = new RelayBox({ apiKey: 'rb_live_invalid', baseUrl });
      await expect(invalid.events.create({ type: 'sdk.denied', payload: {} })).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' });
      const slowServer = createServer((_request, response) => { setTimeout(() => { response.writeHead(200, { 'content-type': 'application/json' }); response.end('{}'); }, 100); });
      await new Promise<void>((resolve) => slowServer.listen(0, '127.0.0.1', resolve));
      const address = slowServer.address();
      if (!address || typeof address === 'string') throw new Error('Could not start timeout test server');
      const timeoutClient = new RelayBox({ apiKey: token, baseUrl: `http://127.0.0.1:${address.port}`, timeoutMs: 5 });
      await expect(timeoutClient.events.create({ type: 'sdk.timeout', payload: {} })).rejects.toMatchObject({ status: 408, code: 'REQUEST_TIMEOUT' });
      await new Promise<void>((resolve, reject) => slowServer.close((error) => error ? reject(error) : resolve()));
    } finally { await app.close(); }
    app = await buildApp({ logger: false, apiKeyPepper: pepper, allowDevelopmentBootstrap: true });
  });
});
