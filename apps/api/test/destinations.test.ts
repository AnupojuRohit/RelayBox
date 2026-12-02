import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db.js';
import { resetDomainTables } from './helpers.js';

describe('Destinations API', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
  app = await buildApp({
    testAuthBypass: true,
    logger: false,
    urlSecurity: { allowPrivateNetworks: false },
  });
});

  beforeEach(async () => {
    await resetDomainTables(prisma);
  });

  afterAll(async () => {
    await resetDomainTables(prisma);
    await app.close();
    await prisma.$disconnect();
  });

  it('creates a destination with a generated secret and omits secret on subsequent reads', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/destinations',
      payload: {
        name: 'Orders Webhook',
        url: 'https://example.com/webhooks/orders',
      },
    });

    expect(createRes.statusCode).toBe(201);
    const created = createRes.json();
    expect(created.id).toBeTypeOf('string');
    expect(created.name).toBe('Orders Webhook');
    expect(created.url).toBe('https://example.com/webhooks/orders');
    expect(created.isActive).toBe(true);
    expect(created.secret).toMatch(/^whsec_[a-f0-9]{64}$/);

    const listRes = await app.inject({
      method: 'GET',
      url: '/destinations',
    });
    expect(listRes.statusCode).toBe(200);
    const listed = listRes.json();
    expect(listed.total).toBe(1);
    expect(listed.items[0].id).toBe(created.id);
    expect(listed.items[0].secret).toBeUndefined();

    const getRes = await app.inject({
      method: 'GET',
      url: `/destinations/${created.id}`,
    });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json().secret).toBeUndefined();
  });

  it('rejects invalid URLs, unsupported schemes, and unsafe localhost/private destinations', async () => {
    const invalidPayloads = [
      { name: 'Bad URL', url: 'not-a-url' },
      { name: 'FTP', url: 'ftp://example.com/hook' },
      { name: 'Localhost', url: 'http://localhost:8080/hook' },
      { name: 'Loopback IP', url: 'http://127.0.0.1:8080/hook' },
      { name: 'Private IP', url: 'http://192.168.1.10/hook' },
      { name: 'Metadata IP', url: 'http://169.254.169.254/latest/meta-data' },
    ];

    for (const payload of invalidPayloads) {
      const res = await app.inject({
        method: 'POST',
        url: '/destinations',
        payload,
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('UNSAFE_DESTINATION');
    }
  });

  it('validates and persists destination rate-limit settings', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/destinations',
      payload: {
        name: 'Rate Limited',
        url: 'https://example.com/rate-limited',
        rateLimitRequestsPerMinute: 60,
      },
    });
    expect(createRes.statusCode).toBe(201);
    expect(createRes.json().rateLimitRequestsPerMinute).toBe(60);
    expect(createRes.json().rateLimitActive).toBe(true);

    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/destinations/${createRes.json().id}`,
      payload: { rateLimitRequestsPerMinute: null },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().rateLimitRequestsPerMinute).toBeNull();
    expect(patchRes.json().rateLimitActive).toBe(false);

    const invalidRes = await app.inject({
      method: 'PATCH',
      url: `/destinations/${createRes.json().id}`,
      payload: { rateLimitRequestsPerMinute: 0 },
    });
    expect(invalidRes.statusCode).toBe(400);
  });

  it('updates a destination and returns 404 for missing destinations', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/destinations',
      payload: {
        name: 'Initial',
        url: 'https://example.com/v1',
      },
    });
    const { id } = createRes.json();

    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/destinations/${id}`,
      payload: {
        name: 'Updated Name',
        isActive: false,
      },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().name).toBe('Updated Name');
    expect(patchRes.json().isActive).toBe(false);
    expect(patchRes.json().secret).toBeUndefined();

    const missingRes = await app.inject({
      method: 'GET',
      url: '/destinations/nonexistent-id',
    });
    expect(missingRes.statusCode).toBe(404);
  });

  it('soft-deletes a destination while preserving its delivery history', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/destinations',
      payload: {
        name: 'Soft Delete Target',
        url: 'https://example.com/hook',
      },
    });
    const { id: destinationId } = createRes.json();

    const eventRes = await app.inject({
      method: 'POST',
      url: '/events',
      payload: {
        type: 'order.created',
        payload: { orderId: 'ord_123' },
      },
    });
    expect(eventRes.statusCode).toBe(202);
    expect(eventRes.json().deliveriesCreated).toBe(1);

    const deleteRes = await app.inject({
      method: 'DELETE',
      url: `/destinations/${destinationId}`,
    });
    expect(deleteRes.statusCode).toBe(200);
    expect(deleteRes.json().deleted).toBe(true);

    // Destination is no longer returned by GET
    const getRes = await app.inject({
      method: 'GET',
      url: `/destinations/${destinationId}`,
    });
    expect(getRes.statusCode).toBe(404);

    // Delivery history remains intact in PostgreSQL
    const deliveries = await prisma.delivery.findMany({
      where: { destinationId },
    });
    expect(deliveries).toHaveLength(1);
  });
});
