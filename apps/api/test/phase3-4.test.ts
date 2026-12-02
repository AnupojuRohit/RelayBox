import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db.js';
import { DeliveryWorker } from '../src/modules/deliveries/delivery-worker.js';
import { resetDomainTables } from './helpers.js';

function startLocalServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${addr.port}/webhook`,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

describe('Phase 3 & Phase 4 APIs (Metrics, Test, Manual Retry, Replay, Heartbeat)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ testAuthBypass: true,
      logger: false,
      urlSecurity: { allowPrivateNetworks: true },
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

  it('tests a destination synthetically without persisting events or deliveries', async () => {
    const srv = await startLocalServer((_req, res) => {
      res.writeHead(200);
      res.end('pong');
    });

    try {
      const destRes = await app.inject({
        method: 'POST',
        url: '/destinations',
        payload: { name: 'Synthetic Target', url: srv.url },
      });
      const destId = destRes.json().id as string;

      const testRes = await app.inject({
        method: 'POST',
        url: `/destinations/${destId}/test`,
      });
      expect(testRes.statusCode).toBe(200);
      expect(testRes.json().persisted).toBe(false);
      expect(testRes.json().ok).toBe(true);
      expect(testRes.json().httpStatus).toBe(200);

      expect(await prisma.event.count()).toBe(0);
      expect(await prisma.delivery.count()).toBe(0);
    } finally {
      await srv.close();
    }
  });

  it('supports manual retry for FAILED deliveries while preserving attempt history', async () => {
    let shouldFail = true;
    const srv = await startLocalServer((_req, res) => {
      res.writeHead(shouldFail ? 400 : 200);
      res.end(shouldFail ? 'bad' : 'ok');
    });

    try {
      await app.inject({
        method: 'POST',
        url: '/destinations',
        payload: { name: 'Retry Target', url: srv.url },
      });
      const evRes = await app.inject({
        method: 'POST',
        url: '/events',
        payload: { type: 'order.created', payload: { id: 1 } },
      });
      const deliveryId = evRes.json().deliveries[0].id as string;

      const worker = new DeliveryWorker({
        prisma,
        logger: app.log,
        urlSecurity: { allowPrivateNetworks: true },
      });

      // 400 fails permanently on attempt 1
      await worker.runOnce();

      // Switch receiver to 200 and manually retry
      shouldFail = false;
      const retryRes = await app.inject({
        method: 'POST',
        url: `/deliveries/${deliveryId}/retry`,
      });
      expect(retryRes.statusCode).toBe(202);
      expect(retryRes.json().status).toBe('PENDING');

      // Retrying while PENDING returns 409
      const conflictRes = await app.inject({
        method: 'POST',
        url: `/deliveries/${deliveryId}/retry`,
      });
      expect(conflictRes.statusCode).toBe(409);

      // Process manual retry
      const tick2 = await worker.runOnce();
      expect(tick2.succeeded).toBe(1);

      const detail = (
        await app.inject({ method: 'GET', url: `/deliveries/${deliveryId}` })
      ).json();
      expect(detail.status).toBe('SUCCEEDED');
      expect(detail.attemptCount).toBe(2);
      expect(detail.attempts).toHaveLength(2);
    } finally {
      await srv.close();
    }
  });

  it('replays an event by creating new isReplay deliveries without overwriting original history', async () => {
    const srv = await startLocalServer((_req, res) => {
      res.writeHead(200);
      res.end('ok');
    });

    try {
      const dRes = await app.inject({
        method: 'POST',
        url: '/destinations',
        payload: { name: 'Replay Target', url: srv.url },
      });
      const destId = dRes.json().id as string;

      const evRes = await app.inject({
        method: 'POST',
        url: '/events',
        payload: { type: 'invoice.paid', payload: { invoiceId: 'inv_7' } },
      });
      const eventId = evRes.json().event.id as string;
      const originalDeliveryId = evRes.json().deliveries[0].id as string;

      const worker = new DeliveryWorker({
        prisma,
        logger: app.log,
        urlSecurity: { allowPrivateNetworks: true },
      });
      await worker.runOnce();

      const replayRes = await app.inject({
        method: 'POST',
        url: `/events/${eventId}/replay`,
        payload: { destinationIds: [destId] },
      });
      expect(replayRes.statusCode).toBe(202);
      expect(replayRes.json().deliveriesCreated).toBe(1);
      expect(replayRes.json().deliveries[0].isReplay).toBe(true);
      expect(replayRes.json().deliveries[0].id).not.toBe(originalDeliveryId);

      const evDetail = (
        await app.inject({ method: 'GET', url: `/events/${eventId}` })
      ).json();
      expect(evDetail.deliveries).toHaveLength(2);
    } finally {
      await srv.close();
    }
  });

  it('aggregates real metrics and reports worker heartbeats in /health/system', async () => {
    const srv = await startLocalServer((_req, res) => {
      res.writeHead(200);
      res.end('ok');
    });

    try {
      await app.inject({
        method: 'POST',
        url: '/destinations',
        payload: { name: 'Metrics Target', url: srv.url },
      });
      await app.inject({
        method: 'POST',
        url: '/events',
        payload: { type: 'user.created', payload: { id: 'u1' } },
      });

      const worker = new DeliveryWorker({
        prisma,
        workerId: 'worker-test-1',
        logger: app.log,
        urlSecurity: { allowPrivateNetworks: true },
      });
      await worker.runOnce();

      const metricsRes = await app.inject({
        method: 'GET',
        url: '/metrics?window=24h',
      });
      expect(metricsRes.statusCode).toBe(200);
      const m = metricsRes.json();
      expect(m.summary.totalEvents).toBe(1);
      expect(m.summary.totalDeliveries).toBe(1);
      expect(m.summary.succeededDeliveries).toBe(1);
      expect(m.summary.successRate).toBe(100);
      expect(m.summary.activeDestinations).toBe(1);

      const sysRes = await app.inject({
        method: 'GET',
        url: '/health/system',
      });
      expect(sysRes.statusCode).toBe(200);
      expect(sysRes.json().worker.status).toBe('healthy');
      expect(sysRes.json().worker.activeWorkers).toBe(1);
    } finally {
      await srv.close();
    }
  });
});
