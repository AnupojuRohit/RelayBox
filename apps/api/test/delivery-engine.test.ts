import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db.js';
import { verifyWebhookSignature } from '../src/lib/crypto.js';
import { recoverStaleDeliveries } from '../src/modules/deliveries/delivery-claimer.js';
import { DeliveryWorker } from '../src/modules/deliveries/delivery-worker.js';
import { resetDomainTables } from './helpers.js';

interface RecordedRequest {
  headers: http.IncomingHttpHeaders;
  rawBody: string;
}

function startTestServer(
  handler: (req: http.IncomingMessage, rawBody: string, res: http.ServerResponse) => void,
): Promise<{ server: http.Server; url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf8');
        handler(req, rawBody, res);
      });
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({
        server,
        url: `http://127.0.0.1:${addr.port}/webhook`,
        close: () =>
          new Promise<void>((resClose) => {
            server.close(() => resClose());
          }),
      });
    });
  });
}

describe('Delivery Engine & Worker Reliability', () => {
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

  it('delivers webhook over HTTP POST with valid HMAC signature and records attempt history', async () => {
    const received: RecordedRequest[] = [];
    const srv = await startTestServer((req, rawBody, res) => {
      received.push({ headers: req.headers, rawBody });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });

    try {
      const destRes = await app.inject({
        method: 'POST',
        url: '/destinations',
        payload: { name: 'Local Receiver', url: srv.url },
      });
      const dest = destRes.json();

      const eventRes = await app.inject({
        method: 'POST',
        url: '/events',
        payload: {
          type: 'payment.captured',
          payload: { paymentId: 'pay_1', amount: 5000 },
        },
      });
      const deliveryId = eventRes.json().deliveries[0].id as string;

      const worker = new DeliveryWorker({
        prisma,
        logger: app.log,
        urlSecurity: { allowPrivateNetworks: true },
      });
      const tick = await worker.runOnce();
      expect(tick.claimed).toBe(1);
      expect(tick.succeeded).toBe(1);

      expect(received).toHaveLength(1);
      const req = received[0]!;
      const sigHeader = req.headers['x-relaybox-signature'] as string;
      expect(sigHeader).toBeTypeOf('string');
      expect(verifyWebhookSignature(dest.secret, sigHeader, req.rawBody)).toBe(true);

      const parsedBody = JSON.parse(req.rawBody);
      expect(parsedBody.id).toBe(deliveryId);
      expect(parsedBody.type).toBe('payment.captured');
      expect(parsedBody.data).toEqual({ paymentId: 'pay_1', amount: 5000 });

      // Inspect via Delivery API
      const listRes = await app.inject({
        method: 'GET',
        url: '/deliveries?status=SUCCEEDED',
      });
      expect(listRes.statusCode).toBe(200);
      expect(listRes.json().total).toBe(1);
      expect(listRes.json().items[0].destination.secret).toBeUndefined();

      const detailRes = await app.inject({
        method: 'GET',
        url: `/deliveries/${deliveryId}`,
      });
      expect(detailRes.statusCode).toBe(200);
      const detail = detailRes.json();
      expect(detail.status).toBe('SUCCEEDED');
      expect(detail.attemptCount).toBe(1);
      expect(detail.attempts).toHaveLength(1);
      expect(detail.attempts[0].httpStatus).toBe(200);
      expect(detail.destination.secret).toBeUndefined();
    } finally {
      await srv.close();
    }
  });

  it('retries on 5xx with exponential backoff and succeeds on subsequent attempt', async () => {
    let callCount = 0;
    const srv = await startTestServer((_req, _rawBody, res) => {
      callCount += 1;
      if (callCount === 1) {
        res.writeHead(503);
        res.end('Service Unavailable');
      } else {
        res.writeHead(200);
        res.end('ok');
      }
    });

    try {
      await app.inject({
        method: 'POST',
        url: '/destinations',
        payload: { name: 'Flaky Receiver', url: srv.url },
      });

      const eventRes = await app.inject({
        method: 'POST',
        url: '/events',
        payload: { type: 'order.updated', payload: { id: 1 } },
      });
      const deliveryId = eventRes.json().deliveries[0].id as string;

      const worker = new DeliveryWorker({
        prisma,
        logger: app.log,
        baseRetryDelayMs: 50,
        urlSecurity: { allowPrivateNetworks: true },
      });

      const firstTick = await worker.runOnce();
      expect(firstTick.retried).toBe(1);

      // Wait past 50ms backoff
      await new Promise((r) => setTimeout(r, 80));

      const secondTick = await worker.runOnce();
      expect(secondTick.succeeded).toBe(1);

      const detailRes = await app.inject({
        method: 'GET',
        url: `/deliveries/${deliveryId}`,
      });
      const detail = detailRes.json();
      expect(detail.status).toBe('SUCCEEDED');
      expect(detail.attemptCount).toBe(2);
      expect(detail.attempts).toHaveLength(2);
      expect(detail.attempts[0].httpStatus).toBe(503);
      expect(detail.attempts[0].errorCode).toBe('HTTP_5XX');
      expect(detail.attempts[1].httpStatus).toBe(200);
    } finally {
      await srv.close();
    }
  });

  it('marks delivery permanently FAILED when maxAttempts is exhausted', async () => {
    const srv = await startTestServer((_req, _rawBody, res) => {
      res.writeHead(500);
      res.end('Internal Error');
    });

    try {
      await app.inject({
        method: 'POST',
        url: '/destinations',
        payload: { name: 'Broken Receiver', url: srv.url },
      });
      const eventRes = await app.inject({
        method: 'POST',
        url: '/events',
        payload: { type: 'job.failed', payload: {} },
      });
      const deliveryId = eventRes.json().deliveries[0].id as string;

      await prisma.delivery.update({
        where: { id: deliveryId },
        data: { maxAttempts: 2 },
      });

      const worker = new DeliveryWorker({
        prisma,
        logger: app.log,
        baseRetryDelayMs: 20,
        urlSecurity: { allowPrivateNetworks: true },
      });

      const t1 = await worker.runOnce();
      expect(t1.retried).toBe(1);

      await new Promise((r) => setTimeout(r, 40));

      const t2 = await worker.runOnce();
      expect(t2.failed).toBe(1);

      const detail = (
        await app.inject({ method: 'GET', url: `/deliveries/${deliveryId}` })
      ).json();
      expect(detail.status).toBe('FAILED');
      expect(detail.attemptCount).toBe(2);
      expect(detail.attempts).toHaveLength(2);
    } finally {
      await srv.close();
    }
  });

  it('does not retry non-retryable 400 Bad Request responses', async () => {
    const srv = await startTestServer((_req, _rawBody, res) => {
      res.writeHead(400);
      res.end('Bad payload');
    });

    try {
      await app.inject({
        method: 'POST',
        url: '/destinations',
        payload: { name: 'Strict Receiver', url: srv.url },
      });
      const eventRes = await app.inject({
        method: 'POST',
        url: '/events',
        payload: { type: 'test.400', payload: {} },
      });
      const deliveryId = eventRes.json().deliveries[0].id as string;

      const worker = new DeliveryWorker({
        prisma,
        logger: app.log,
        urlSecurity: { allowPrivateNetworks: true },
      });
      const tick = await worker.runOnce();
      expect(tick.failed).toBe(1);

      const detail = (
        await app.inject({ method: 'GET', url: `/deliveries/${deliveryId}` })
      ).json();
      expect(detail.status).toBe('FAILED');
      expect(detail.attemptCount).toBe(1);
      expect(detail.lastErrorCode).toBe('HTTP_4XX');
    } finally {
      await srv.close();
    }
  });

  it('handles HTTP timeouts and connection failures cleanly', async () => {
    const slowSrv = await startTestServer((_req, _rawBody, _res) => {
      // Intentionally never respond so timeout triggers
    });

    // Find an unused port for connection failure
    const closedPort = 59999;

    try {
      await app.inject({
        method: 'POST',
        url: '/destinations',
        payload: { name: 'Slow Receiver', url: slowSrv.url },
      });
      await app.inject({
        method: 'POST',
        url: '/destinations',
        payload: { name: 'Closed Receiver', url: `http://127.0.0.1:${closedPort}/hook` },
      });

      const eventRes = await app.inject({
        method: 'POST',
        url: '/events',
        payload: { type: 'network.test', payload: {} },
      });
      const deliveries = eventRes.json().deliveries as Array<{ id: string }>;
      expect(deliveries).toHaveLength(2);

      const worker = new DeliveryWorker({
        prisma,
        logger: app.log,
        httpTimeoutMs: 150,
        baseRetryDelayMs: 5000,
        urlSecurity: { allowPrivateNetworks: true },
      });

      const tick = await worker.runOnce();
      expect(tick.retried).toBe(2);

      const all = (await app.inject({ method: 'GET', url: '/deliveries' })).json();
      const codes = all.items.map((d: { lastErrorCode: string }) => d.lastErrorCode);
      expect(codes).toContain('TIMEOUT');
      expect(codes).toContain('CONNECTION_ERROR');
    } finally {
      await slowSrv.close();
    }
  });

  it('prevents concurrent workers from claiming and delivering the same delivery twice', async () => {
    let hitCount = 0;
    const srv = await startTestServer(async (_req, _rawBody, res) => {
      hitCount += 1;
      await new Promise((r) => setTimeout(r, 40));
      res.writeHead(200);
      res.end('ok');
    });

    try {
      await app.inject({
        method: 'POST',
        url: '/destinations',
        payload: { name: 'Concurrency Receiver', url: srv.url },
      });
      await app.inject({
        method: 'POST',
        url: '/events',
        payload: { type: 'concurrent.test', payload: {} },
      });

      const workerA = new DeliveryWorker({
        prisma,
        workerId: 'worker-a',
        logger: app.log,
        urlSecurity: { allowPrivateNetworks: true },
      });
      const workerB = new DeliveryWorker({
        prisma,
        workerId: 'worker-b',
        logger: app.log,
        urlSecurity: { allowPrivateNetworks: true },
      });

      const [resA, resB] = await Promise.all([workerA.runOnce(), workerB.runOnce()]);
      expect(resA.claimed + resB.claimed).toBe(1);
      expect(resA.succeeded + resB.succeeded).toBe(1);
      expect(hitCount).toBe(1);
    } finally {
      await srv.close();
    }
  });

  it('recovers stale PROCESSING deliveries whose worker lease has expired', async () => {
    const srv = await startTestServer((_req, _rawBody, res) => {
      res.writeHead(200);
      res.end('ok');
    });

    try {
      await app.inject({
        method: 'POST',
        url: '/destinations',
        payload: { name: 'Recovery Receiver', url: srv.url },
      });
      const eventRes = await app.inject({
        method: 'POST',
        url: '/events',
        payload: { type: 'recovery.test', payload: {} },
      });
      const deliveryId = eventRes.json().deliveries[0].id as string;

      // Simulate a crashed worker that left the delivery in PROCESSING 60s ago
      await prisma.delivery.update({
        where: { id: deliveryId },
        data: {
          status: 'PROCESSING',
          lockedAt: new Date(Date.now() - 60_000),
          lockedBy: 'crashed-worker',
        },
      });

      const recovered = await recoverStaleDeliveries(prisma, 30_000);
      expect(recovered).toBe(1);

      const worker = new DeliveryWorker({
        prisma,
        logger: app.log,
        urlSecurity: { allowPrivateNetworks: true },
      });
      const tick = await worker.runOnce();
      expect(tick.succeeded).toBe(1);
    } finally {
      await srv.close();
    }
  });
});
