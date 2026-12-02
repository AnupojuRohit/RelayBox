import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db.js';

describe('Health endpoints', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ testAuthBypass: true, logger: false });
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('GET /health returns ok without requiring database', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ok',
      service: 'relaybox-api',
    });
  });

  it('serves locally hosted interactive docs and the OpenAPI contract', async () => {
    expect((await app.inject({ method: 'GET', url: '/docs' })).statusCode).toBe(200);
    const contract = await app.inject({ method: 'GET', url: '/openapi.yaml' });
    expect(contract.statusCode).toBe(200);
    expect(contract.body).toContain('/api-keys');
    expect((await app.inject({ method: 'GET', url: '/docs-assets/swagger-ui-bundle.js' })).statusCode).toBe(200);
  });

  it('GET /health/db returns connected when PostgreSQL is reachable', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/health/db',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ok',
      database: 'connected',
    });
  });
});
