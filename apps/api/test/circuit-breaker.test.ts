import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CircuitState, PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildReceiverApp } from '../../receiver/src/app.js';
import { buildApp } from '../src/app.js';
import { reserveCircuitBreakerSlot } from '../src/modules/deliveries/circuit-breaker.js';
import { DeliveryWorker } from '../src/modules/deliveries/delivery-worker.js';
import { resetDomainTables } from './helpers.js';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://relaybox:relaybox@127.0.0.1:5432/relaybox_test?schema=public';

describe('Phase 7 — Destination Circuit Breaker Integration Tests', () => {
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
    receiverDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relaybox-cb-rcvr-'));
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
      payload: { mode: '200', delayMs: 20, signingSecret: '' },
    });
  });

  afterAll(async () => {
    await resetDomainTables(testPrisma);
    await apiApp.close();
    await receiverApp.close();
    await testPrisma.$disconnect();
    fs.rmSync(receiverDataDir, { recursive: true, force: true });
  });

  it('1, 2, 3, 4. Healthy stays CLOSED; failures open circuit; OPEN prevents HTTP requests and fake attempts', async () => {
    const dest = (
      await apiApp.inject({
        method: 'POST',
        url: '/destinations',
        payload: {
          name: 'CB Target',
          url: receiverUrl,
          circuitFailureThreshold: 2,
          circuitOpenDurationMs: 10000,
        },
      })
    ).json();

    const worker = new DeliveryWorker({
      prisma: testPrisma,
      logger: apiApp.log,
      baseRetryDelayMs: 5000,
      urlSecurity: { allowPrivateNetworks: true },
    });

    // 1. Healthy delivery keeps CLOSED
    await apiApp.inject({
      method: 'POST',
      url: '/events',
      payload: { type: 'cb.ok', payload: {} },
    });
    expect((await worker.runOnce()).succeeded).toBe(1);
    let detail = (await apiApp.inject({ method: 'GET', url: `/destinations/${dest.id}` })).json();
    expect(detail.circuit.state).toBe('CLOSED');
    expect(detail.health).toBe('HEALTHY');

    // 2. Two 500 failures open the circuit
    await receiverApp.inject({ method: 'PATCH', url: '/api/config', payload: { mode: '500' } });
    await apiApp.inject({ method: 'POST', url: '/events', payload: { type: 'cb.f1', payload: {} } });
    await apiApp.inject({ method: 'POST', url: '/events', payload: { type: 'cb.f2', payload: {} } });
    await worker.runOnce();

    detail = (await apiApp.inject({ method: 'GET', url: `/destinations/${dest.id}` })).json();
    expect(detail.circuit.state).toBe('OPEN');
    expect(detail.health).toBe('OPEN_CIRCUIT');
    expect(detail.circuit.openUntil).not.toBeNull();

    // 3 & 4. New event while OPEN does not send HTTP requests or create fake attempts
    const beforeCount = (await receiverApp.inject({ method: 'GET', url: '/api/requests' })).json().items.length;
    const ev3 = (
      await apiApp.inject({ method: 'POST', url: '/events', payload: { type: 'cb.blocked', payload: {} } })
    ).json();
    const blockedTick = await worker.runOnce();
    expect(blockedTick.claimed).toBe(0);

    const afterCount = (await receiverApp.inject({ method: 'GET', url: '/api/requests' })).json().items.length;
    expect(afterCount).toBe(beforeCount);

    const blockedDel = (
      await apiApp.inject({ method: 'GET', url: `/deliveries/${ev3.deliveries[0].id}` })
    ).json();
    expect(blockedDel.status).toBe('PENDING');
    expect(blockedDel.attempts).toHaveLength(0);
  });

  it('5, 6, 7, 8, 11. Open expires -> HALF_OPEN probes -> success closes / failure reopens / survives worker restart', async () => {
    const dest = (
      await apiApp.inject({
        method: 'POST',
        url: '/destinations',
        payload: {
          name: 'Recovery Target',
          url: receiverUrl,
          circuitFailureThreshold: 1,
          circuitOpenDurationMs: 1000,
          circuitHalfOpenMaxProbes: 1,
          circuitSuccessThreshold: 2,
        },
      })
    ).json();

    await receiverApp.inject({ method: 'PATCH', url: '/api/config', payload: { mode: '500' } });
    await apiApp.inject({ method: 'POST', url: '/events', payload: { type: 'cb.open', payload: {} } });

    const worker1 = new DeliveryWorker({
      prisma: testPrisma,
      workerId: 'w-cb-1',
      logger: apiApp.log,
      urlSecurity: { allowPrivateNetworks: true },
    });
    await worker1.runOnce();

    // Simulate open duration expired + worker restart (new worker2 instance)
    await testPrisma.destination.update({
      where: { id: dest.id },
      data: { circuitOpenUntil: new Date(Date.now() - 100) },
    });

    const worker2 = new DeliveryWorker({
      prisma: testPrisma,
      workerId: 'w-cb-2',
      logger: apiApp.log,
      urlSecurity: { allowPrivateNetworks: true },
    });

    // 8. Probe fails -> reopens circuit
    await apiApp.inject({ method: 'POST', url: '/events', payload: { type: 'cb.probe_fail', payload: {} } });
    await worker2.runOnce();
    let detail = (await apiApp.inject({ method: 'GET', url: `/destinations/${dest.id}` })).json();
    expect(detail.circuit.state).toBe('OPEN');

    // Expire openUntil again and switch receiver to 200
    await testPrisma.destination.update({
      where: { id: dest.id },
      data: { circuitOpenUntil: new Date(Date.now() - 100) },
    });
    await receiverApp.inject({ method: 'PATCH', url: '/api/config', payload: { mode: '200' } });

    // Probe 1 succeeds -> still HALF_OPEN (successThreshold = 2)
    await apiApp.inject({ method: 'POST', url: '/events', payload: { type: 'cb.probe_ok1', payload: {} } });
    await worker2.runOnce();
    detail = (await apiApp.inject({ method: 'GET', url: `/destinations/${dest.id}` })).json();
    expect(detail.circuit.state).toBe('HALF_OPEN');
    expect(detail.health).toBe('RECOVERING');

    // Probe 2 succeeds -> closes circuit!
    await apiApp.inject({ method: 'POST', url: '/events', payload: { type: 'cb.probe_ok2', payload: {} } });
    await worker2.runOnce();
    detail = (await apiApp.inject({ method: 'GET', url: `/destinations/${dest.id}` })).json();
    expect(detail.circuit.state).toBe('CLOSED');
    expect(detail.health).toBe('HEALTHY');
  });

  it('9 & 10. Concurrent workers cannot exceed HALF_OPEN probe limit, and expired probe reservations recover', async () => {
    const dest = (
      await apiApp.inject({
        method: 'POST',
        url: '/destinations',
        payload: {
          name: 'Probe Cap Target',
          url: receiverUrl,
          circuitHalfOpenMaxProbes: 1,
        },
      })
    ).json();

    await testPrisma.destination.update({
      where: { id: dest.id },
      data: { circuitState: CircuitState.HALF_OPEN, circuitHalfOpenInFlight: 0 },
    });

    const [r1, r2, r3] = await Promise.all([
      reserveCircuitBreakerSlot(testPrisma, dest.id, 5000),
      reserveCircuitBreakerSlot(testPrisma, dest.id, 5000),
      reserveCircuitBreakerSlot(testPrisma, dest.id, 5000),
    ]);

    const allowedCount = [r1, r2, r3].filter((r) => r.allowed).length;
    expect(allowedCount).toBe(1);

    // 10. Simulate worker crash leaving probe reservation expired
    await testPrisma.destination.update({
      where: { id: dest.id },
      data: {
        circuitHalfOpenInFlight: 1,
        circuitHalfOpenProbeReservedAt: new Date(Date.now() - 10_000),
      },
    });

    const recovered = await reserveCircuitBreakerSlot(testPrisma, dest.id, 5000);
    expect(recovered.allowed).toBe(true);
    expect(recovered.isProbe).toBe(true);
  });

  it('12, 13, 14, 15. Coexists with rate limits, manual retry, event replay, and fair scheduling', async () => {
    const openDest = (
      await apiApp.inject({
        method: 'POST',
        url: '/destinations',
        payload: {
          name: 'Open Dest',
          url: receiverUrl,
          circuitFailureThreshold: 1,
          circuitOpenDurationMs: 60000,
        },
      })
    ).json();

    // Fail once with 400 (permanent delivery failure, does NOT open circuit)
    await receiverApp.inject({ method: 'PATCH', url: '/api/config', payload: { mode: '400' } });
    const ev400 = (
      await apiApp.inject({ method: 'POST', url: '/events', payload: { type: 'cb.400', payload: {} } })
    ).json();

    const worker = new DeliveryWorker({
      prisma: testPrisma,
      logger: apiApp.log,
      urlSecurity: { allowPrivateNetworks: true },
    });
    await worker.runOnce();
    expect(
      (await apiApp.inject({ method: 'GET', url: `/destinations/${openDest.id}` })).json().circuit.state,
    ).toBe('CLOSED');

    // Open circuit manually via 500
    await receiverApp.inject({ method: 'PATCH', url: '/api/config', payload: { mode: '500' } });
    await apiApp.inject({ method: 'POST', url: '/events', payload: { type: 'cb.500', payload: {} } });
    await worker.runOnce();
    expect(
      (await apiApp.inject({ method: 'GET', url: `/destinations/${openDest.id}` })).json().circuit.state,
    ).toBe('OPEN');

    // 13 & 14. Manual retry & Event replay while circuit is OPEN keep deliveries PENDING without HTTP calls
    await apiApp.inject({ method: 'POST', url: `/deliveries/${ev400.deliveries[0].id}/retry` });
    await apiApp.inject({
      method: 'POST',
      url: `/events/${ev400.event.id}/replay`,
      payload: { destinationIds: [openDest.id] },
    });

    // 15. Healthy destination still makes progress while Open Dest is OPEN!
    await receiverApp.inject({ method: 'PATCH', url: '/api/config', payload: { mode: '200' } });
    const healthyDest = (
      await apiApp.inject({
        method: 'POST',
        url: '/destinations',
        payload: { name: 'Healthy Dest', url: receiverUrl, rateLimitRequestsPerMinute: 10 },
      })
    ).json();
    await apiApp.inject({ method: 'POST', url: '/events', payload: { type: 'cb.healthy', payload: {} } });

    const tick = await worker.runOnce();
    expect(tick.succeeded).toBe(1);
    expect(
      await testPrisma.delivery.count({
        where: { destinationId: healthyDest.id, status: 'SUCCEEDED' },
      }),
    ).toBe(1);
    expect(
      await testPrisma.delivery.count({
        where: { destinationId: openDest.id, status: 'PENDING' },
      }),
    ).toBeGreaterThanOrEqual(2);

    // Administrative reset closes circuit
    const resetRes = await apiApp.inject({
      method: 'POST',
      url: `/destinations/${openDest.id}/circuit/reset`,
    });
    expect(resetRes.statusCode).toBe(200);
    expect(resetRes.json().circuit.state).toBe('CLOSED');
  });
});
