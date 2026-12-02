import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildReceiverApp } from '../../receiver/src/app.js';
import { buildApp } from '../src/app.js';
import { recoverStaleDeliveries } from '../src/modules/deliveries/delivery-claimer.js';
import { DeliveryWorker } from '../src/modules/deliveries/delivery-worker.js';
import { resetDomainTables } from './helpers.js';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://relaybox:relaybox@127.0.0.1:5432/relaybox_test?schema=public';

if (!new URL(TEST_DB_URL).pathname.split('/')[1]?.endsWith('_test')) {
  throw new Error('Integration tests require a database name ending in _test');
}

describe('Full Boundary Integration Tests (API + Worker + PostgreSQL + Receiver)', () => {
  let testPrisma: PrismaClient;
  let apiApp: FastifyInstance;
  let receiverApp: FastifyInstance;
  let receiverUrl: string;
  let receiverDataDir: string;

  beforeAll(async () => {
    testPrisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } });
    apiApp = await buildApp({ testAuthBypass: true,
      prisma: testPrisma,
      logger: false,
      urlSecurity: { allowPrivateNetworks: true },
    });
    receiverDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relaybox-int-rcvr-'));
    const built = await buildReceiverApp({ dataDir: receiverDataDir, logger: false });
    receiverApp = built.app;
    const addr = await receiverApp.listen({ port: 0, host: '127.0.0.1' });
    receiverUrl = `${addr}/webhook`;
  });

  beforeEach(async () => {
    await resetDomainTables(testPrisma);
    await receiverApp.inject({ method: 'DELETE', url: '/api/requests' });
    await receiverApp.inject({
      method: 'PATCH',
      url: '/api/config',
      payload: { mode: '200', delayMs: 50, signingSecret: '' },
    });
  });

  afterAll(async () => {
    await resetDomainTables(testPrisma);
    await apiApp.close();
    await receiverApp.close();
    await testPrisma.$disconnect();
    fs.rmSync(receiverDataDir, { recursive: true, force: true });
  });

  it('1 & 7. End-to-end delivery with HMAC verification persisted in receiver', async () => {
    const dest = (
      await apiApp.inject({
        method: 'POST',
        url: '/destinations',
        payload: { name: 'Int Receiver', url: receiverUrl },
      })
    ).json();

    await receiverApp.inject({
      method: 'PATCH',
      url: '/api/config',
      payload: { mode: '200', signingSecret: dest.secret },
    });

    const evRes = await apiApp.inject({
      method: 'POST',
      url: '/events',
      payload: { type: 'order.created', payload: { orderId: 'ord_int_1' } },
    });
    expect(evRes.statusCode).toBe(202);

    const worker = new DeliveryWorker({
      prisma: testPrisma,
      logger: apiApp.log,
      urlSecurity: { allowPrivateNetworks: true },
    });
    const tick = await worker.runOnce();
    expect(tick.succeeded).toBe(1);

    const rcvd = (await receiverApp.inject({ method: 'GET', url: '/api/requests' })).json().items;
    expect(rcvd).toHaveLength(1);
    expect(rcvd[0].signatureStatus).toBe('valid');
    expect(rcvd[0].eventType).toBe('order.created');
  });

  it('2. Enforces idempotency across duplicate event submissions', async () => {
    await apiApp.inject({
      method: 'POST',
      url: '/destinations',
      payload: { name: 'Idem Receiver', url: receiverUrl },
    });

    const r1 = await apiApp.inject({
      method: 'POST',
      url: '/events',
      headers: { 'idempotency-key': 'int-idem-1' },
      payload: { type: 'user.created', payload: { id: 'u1' } },
    });
    const r2 = await apiApp.inject({
      method: 'POST',
      url: '/events',
      headers: { 'idempotency-key': 'int-idem-1' },
      payload: { type: 'user.created', payload: { id: 'u1' } },
    });

    expect(r1.statusCode).toBe(202);
    expect(r2.statusCode).toBe(200);
    expect(r2.json().deduplicated).toBe(true);
    expect(await testPrisma.event.count()).toBe(1);
    expect(await testPrisma.delivery.count()).toBe(1);
  });

  it('3. Schedules and completes retry on HTTP 500', async () => {
    await apiApp.inject({
      method: 'POST',
      url: '/destinations',
      payload: { name: 'Retry Receiver', url: receiverUrl },
    });
    await receiverApp.inject({ method: 'PATCH', url: '/api/config', payload: { mode: '500' } });

    const ev = (
      await apiApp.inject({
        method: 'POST',
        url: '/events',
        payload: { type: 'retry.test', payload: {} },
      })
    ).json();
    const deliveryId = ev.deliveries[0].id as string;

    const worker = new DeliveryWorker({
      prisma: testPrisma,
      logger: apiApp.log,
      baseRetryDelayMs: 50,
      urlSecurity: { allowPrivateNetworks: true },
    });

    expect((await worker.runOnce()).retried).toBe(1);

    await receiverApp.inject({ method: 'PATCH', url: '/api/config', payload: { mode: '200' } });
    await new Promise((r) => setTimeout(r, 80));

    expect((await worker.runOnce()).succeeded).toBe(1);
    const detail = (await apiApp.inject({ method: 'GET', url: `/deliveries/${deliveryId}` })).json();
    expect(detail.status).toBe('SUCCEEDED');
    expect(detail.attempts).toHaveLength(2);
  });

  it('4, 5 & 6. HTTP 400 permanent failure -> Manual Retry -> Event Replay', async () => {
    const dest = (
      await apiApp.inject({
        method: 'POST',
        url: '/destinations',
        payload: { name: 'Control Receiver', url: receiverUrl },
      })
    ).json();
    await receiverApp.inject({ method: 'PATCH', url: '/api/config', payload: { mode: '400' } });

    const ev = (
      await apiApp.inject({
        method: 'POST',
        url: '/events',
        payload: { type: 'control.test', payload: { v: 1 } },
      })
    ).json();
    const eventId = ev.event.id as string;
    const deliveryId = ev.deliveries[0].id as string;

    const worker = new DeliveryWorker({
      prisma: testPrisma,
      logger: apiApp.log,
      urlSecurity: { allowPrivateNetworks: true },
    });

    expect((await worker.runOnce()).failed).toBe(1);

    // Manual retry after switching receiver to 200
    await receiverApp.inject({ method: 'PATCH', url: '/api/config', payload: { mode: '200' } });
    const retryRes = await apiApp.inject({ method: 'POST', url: `/deliveries/${deliveryId}/retry` });
    expect(retryRes.statusCode).toBe(202);
    expect((await worker.runOnce()).succeeded).toBe(1);

    const retriedDetail = (await apiApp.inject({ method: 'GET', url: `/deliveries/${deliveryId}` })).json();
    expect(retriedDetail.attempts).toHaveLength(2);

    // Event replay creates a new delivery while preserving original
    const replayRes = await apiApp.inject({
      method: 'POST',
      url: `/events/${eventId}/replay`,
      payload: { destinationIds: [dest.id] },
    });
    expect(replayRes.statusCode).toBe(202);
    expect((await worker.runOnce()).succeeded).toBe(1);

    const evDetail = (await apiApp.inject({ method: 'GET', url: `/events/${eventId}` })).json();
    expect(evDetail.deliveries).toHaveLength(2);
  });

  it('8. Enforces per-destination per-minute rate limit via PostgreSQL reservations', async () => {
    await apiApp.inject({
      method: 'POST',
      url: '/destinations',
      payload: { name: 'RateLimited', url: receiverUrl, rateLimitRequestsPerMinute: 2 },
    });

    for (let i = 0; i < 4; i++) {
      await apiApp.inject({
        method: 'POST',
        url: '/events',
        payload: { type: 'rl.test', payload: { i } },
      });
    }

    const worker = new DeliveryWorker({
      prisma: testPrisma,
      logger: apiApp.log,
      batchSize: 10,
      concurrency: 4,
      urlSecurity: { allowPrivateNetworks: true },
    });

    const tick = await worker.runOnce();
    expect(tick.succeeded).toBe(2);
    expect(tick.rateLimitDelayed).toBe(2);

    const rcvd = (await receiverApp.inject({ method: 'GET', url: '/api/requests' })).json().items;
    expect(rcvd).toHaveLength(2);
  });

  it('9 & 10. Bounds worker concurrency and prevents duplicate claims across multiple workers', async () => {
    let activeNow = 0;
    let maxObserved = 0;
    await receiverApp.inject({
      method: 'PATCH',
      url: '/api/config',
      payload: { mode: 'delay', delayMs: 60 },
    });

    await apiApp.inject({
      method: 'POST',
      url: '/destinations',
      payload: { name: 'Slow Target', url: receiverUrl },
    });

    for (let i = 0; i < 6; i++) {
      await apiApp.inject({
        method: 'POST',
        url: '/events',
        payload: { type: 'conc.test', payload: { i } },
      });
    }

    const workerA = new DeliveryWorker({
      prisma: testPrisma,
      workerId: 'w-a',
      batchSize: 3,
      concurrency: 2,
      heartbeatIntervalMs: 1,
      logger: apiApp.log,
      urlSecurity: { allowPrivateNetworks: true },
    });
    const workerB = new DeliveryWorker({
      prisma: testPrisma,
      workerId: 'w-b',
      batchSize: 3,
      concurrency: 2,
      heartbeatIntervalMs: 1,
      logger: apiApp.log,
      urlSecurity: { allowPrivateNetworks: true },
    });

    const pollInterval = setInterval(async () => {
      try {
        const heartbeats = await testPrisma.workerHeartbeat.findMany({
          where: { id: { in: ['w-a', 'w-b'] } },
        });
        activeNow = heartbeats.reduce((sum, h) => sum + h.activeCount, 0);
        if (activeNow > maxObserved) maxObserved = activeNow;
      } catch {
        // Ignore transient errors if test ends
      }
    }, 10);

    let resA;
    let resB;
    try {
      [resA, resB] = await Promise.all([workerA.runOnce(), workerB.runOnce()]);
    } finally {
      clearInterval(pollInterval);
    }

    expect(resA.succeeded + resB.succeeded).toBe(6);
    expect(maxObserved).toBeLessThanOrEqual(4); // 2 workers * concurrency 2

    const rcvd = (await receiverApp.inject({ method: 'GET', url: '/api/requests' })).json().items;
    expect(rcvd).toHaveLength(6);
  });

  it('11. Recovers expired PROCESSING leases after worker interruption', async () => {
    await apiApp.inject({
      method: 'POST',
      url: '/destinations',
      payload: { name: 'Lease Target', url: receiverUrl },
    });
    const ev = (
      await apiApp.inject({
        method: 'POST',
        url: '/events',
        payload: { type: 'lease.test', payload: {} },
      })
    ).json();

    await testPrisma.delivery.update({
      where: { id: ev.deliveries[0].id },
      data: {
        status: 'PROCESSING',
        lockedAt: new Date(Date.now() - 60_000),
        lockedBy: 'dead-worker',
      },
    });

    const recovered = await recoverStaleDeliveries(testPrisma, 30_000);
    expect(recovered).toBe(1);

    const worker = new DeliveryWorker({
      prisma: testPrisma,
      logger: apiApp.log,
      urlSecurity: { allowPrivateNetworks: true },
    });
    expect((await worker.runOnce()).succeeded).toBe(1);
  });

  it('12. Fair scheduling allows smaller destination backlog to progress despite noisy destination', async () => {
    const noisyDest = (
      await apiApp.inject({
        method: 'POST',
        url: '/destinations',
        payload: { name: 'Noisy Dest', url: receiverUrl },
      })
    ).json();

    // Create 15 events while only Noisy Dest exists
    for (let i = 0; i < 15; i++) {
      await apiApp.inject({
        method: 'POST',
        url: '/events',
        payload: { type: 'noisy.event', payload: { i } },
      });
    }

    // Now register Small Dest and send 2 events
    const smallDest = (
      await apiApp.inject({
        method: 'POST',
        url: '/destinations',
        payload: { name: 'Small Dest', url: receiverUrl },
      })
    ).json();

    for (let i = 0; i < 2; i++) {
      await apiApp.inject({
        method: 'POST',
        url: '/events',
        payload: { type: 'small.event', payload: { i } },
      });
    }

    // Claim a single batch of 4: fair scheduling should include both destinations!
    const worker = new DeliveryWorker({
      prisma: testPrisma,
      batchSize: 4,
      concurrency: 2,
      logger: apiApp.log,
      urlSecurity: { allowPrivateNetworks: true },
    });
    const tick = await worker.runOnce();
    expect(tick.succeeded).toBe(4);

    const smallSucceeded = await testPrisma.delivery.count({
      where: { destinationId: smallDest.id, status: 'SUCCEEDED' },
    });
    const noisySucceeded = await testPrisma.delivery.count({
      where: { destinationId: noisyDest.id, status: 'SUCCEEDED' },
    });

    expect(smallSucceeded).toBeGreaterThanOrEqual(1);
    expect(noisySucceeded).toBeGreaterThanOrEqual(1);
  });
});
