import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db.js';
import { resetDomainTables } from './helpers.js';

describe('Events Ingestion API', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ testAuthBypass: true, logger: false });
  });

  beforeEach(async () => {
    await resetDomainTables(prisma);
  });

  afterAll(async () => {
    await resetDomainTables(prisma);
    await app.close();
    await prisma.$disconnect();
  });

  it('persists an event and creates PENDING deliveries only for active non-deleted destinations', async () => {
    const active1 = await app.inject({
      method: 'POST',
      url: '/destinations',
      payload: { name: 'Active 1', url: 'https://example.com/1' },
    });
    const active2 = await app.inject({
      method: 'POST',
      url: '/destinations',
      payload: { name: 'Active 2', url: 'https://example.com/2' },
    });
    await app.inject({
      method: 'POST',
      url: '/destinations',
      payload: { name: 'Inactive', url: 'https://example.com/3', isActive: false },
    });

    const res = await app.inject({
      method: 'POST',
      url: '/events',
      payload: {
        type: 'invoice.paid',
        payload: { invoiceId: 'inv_1', amountCents: 2500 },
      },
    });

    expect(res.statusCode).toBe(202);
    const body = res.json();
    expect(body.deduplicated).toBe(false);
    expect(body.deliveriesCreated).toBe(2);
    expect(body.deliveries).toHaveLength(2);
    expect(body.deliveries.every((d: { status: string }) => d.status === 'PENDING')).toBe(true);

    const destIds = body.deliveries.map((d: { destinationId: string }) => d.destinationId);
    expect(destIds).toContain(active1.json().id);
    expect(destIds).toContain(active2.json().id);

    const getEventRes = await app.inject({
      method: 'GET',
      url: `/events/${body.event.id}`,
    });
    expect(getEventRes.statusCode).toBe(200);
    expect(getEventRes.json().deliveries).toHaveLength(2);
  });

  it('accepts an event even when zero active destinations exist', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/events',
      payload: {
        type: 'user.signed_up',
        payload: { userId: 'usr_1' },
      },
    });

    expect(res.statusCode).toBe(202);
    expect(res.json().deliveriesCreated).toBe(0);
    expect(res.json().deliveries).toEqual([]);
  });

  it('rejects invalid event payloads with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/events',
      payload: {
        type: 'invalid event type with spaces',
        payload: 'not-an-object',
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('enforces idempotency across duplicate POST /events requests', async () => {
    await app.inject({
      method: 'POST',
      url: '/destinations',
      payload: { name: 'Target', url: 'https://example.com/hook' },
    });

    const first = await app.inject({
      method: 'POST',
      url: '/events',
      headers: {
        'idempotency-key': 'idem-key-123',
      },
      payload: {
        type: 'order.created',
        payload: { orderId: 'ord_99' },
      },
    });
    expect(first.statusCode).toBe(202);
    expect(first.json().deduplicated).toBe(false);
    expect(first.json().deliveriesCreated).toBe(1);

    const second = await app.inject({
      method: 'POST',
      url: '/events',
      headers: {
        'idempotency-key': 'idem-key-123',
      },
      payload: {
        type: 'order.created',
        payload: { orderId: 'ord_99' },
      },
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().deduplicated).toBe(true);
    expect(second.json().deliveriesCreated).toBe(0);
    expect(second.json().event.id).toBe(first.json().event.id);

    const eventCount = await prisma.event.count();
    const deliveryCount = await prisma.delivery.count();
    expect(eventCount).toBe(1);
    expect(deliveryCount).toBe(1);
  });
});
