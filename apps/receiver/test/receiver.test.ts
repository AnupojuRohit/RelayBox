import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildReceiverApp } from '../src/app.js';

function signBody(secret: string, timestampSec: number, rawBody: string): string {
  const digest = crypto
    .createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`, 'utf8')
    .digest('hex');
  return `t=${timestampSec},v1=${digest}`;
}

describe('Local Webhook Receiver (apps/receiver)', () => {
  let tempDir: string;
  let app: FastifyInstance;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relaybox-rcvr-test-'));
    const built = await buildReceiverApp({ dataDir: tempDir, logger: false });
    app = built.app;
  });

  afterEach(async () => {
    await app.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('starts up and responds to GET /health', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', service: 'relaybox-receiver' });
  });

  it('persists incoming request, headers, payload, and timestamps', async () => {
    const payload = JSON.stringify({ id: 'del_1', type: 'order.created', data: { amount: 500 } });
    const res = await app.inject({
      method: 'POST',
      url: '/webhook',
      headers: {
        'content-type': 'application/json',
        'x-relaybox-delivery-id': 'del_1',
        'x-relaybox-event-id': 'evt_1',
        'x-relaybox-event-type': 'order.created',
        'x-relaybox-attempt': '1',
      },
      payload,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().signatureStatus).toBe('unavailable');

    const listRes = await app.inject({ method: 'GET', url: '/api/requests' });
    expect(listRes.statusCode).toBe(200);
    const items = listRes.json().items;
    expect(items).toHaveLength(1);
    expect(items[0].deliveryId).toBe('del_1');
    expect(items[0].eventId).toBe('evt_1');
    expect(items[0].eventType).toBe('order.created');
    expect(items[0].attempt).toBe('1');
    expect(items[0].parsedBody).toEqual({ id: 'del_1', type: 'order.created', data: { amount: 500 } });
    expect(items[0].headers['x-relaybox-delivery-id']).toBe('del_1');
    expect(Number.isNaN(Date.parse(items[0].receivedAt))).toBe(false);
  });

  it('verifies valid HMAC signatures and rejects invalid signatures or expired timestamps', async () => {
    const secret = 'whsec_test_secret_123456';
    await app.inject({
      method: 'PATCH',
      url: '/api/config',
      payload: { signingSecret: secret },
    });

    const body = JSON.stringify({ id: 'del_2', type: 'invoice.paid' });
    const nowSec = Math.floor(Date.now() / 1000);

    // Valid signature
    const validRes = await app.inject({
      method: 'POST',
      url: '/webhook',
      headers: {
        'content-type': 'application/json',
        'x-relaybox-signature': signBody(secret, nowSec, body),
      },
      payload: body,
    });
    expect(validRes.statusCode).toBe(200);
    expect(validRes.json().signatureStatus).toBe('valid');

    // Invalid signature
    await app.inject({
      method: 'POST',
      url: '/webhook',
      headers: {
        'content-type': 'application/json',
        'x-relaybox-signature': signBody('whsec_wrong', nowSec, body),
      },
      payload: body,
    });

    // Expired timestamp (> 300s old)
    await app.inject({
      method: 'POST',
      url: '/webhook',
      headers: {
        'content-type': 'application/json',
        'x-relaybox-signature': signBody(secret, nowSec - 600, body),
      },
      payload: body,
    });

    const list = (await app.inject({ method: 'GET', url: '/api/requests' })).json().items;
    expect(list).toHaveLength(3);
    expect(list[0].signatureStatus).toBe('invalid');
    expect(list[0].signatureReason).toMatch(/tolerance/i);
    expect(list[1].signatureStatus).toBe('invalid');
    expect(list[2].signatureStatus).toBe('valid');
  });

  it('simulates HTTP 200, 400, 429, 500, 503, and delayed responses', async () => {
    for (const mode of ['200', '400', '429', '500', '503'] as const) {
      await app.inject({
        method: 'PATCH',
        url: '/api/config',
        payload: { mode },
      });
      const res = await app.inject({
        method: 'POST',
        url: '/webhook',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ mode }),
      });
      expect(res.statusCode).toBe(Number(mode));
    }

    // Delayed response
    await app.inject({
      method: 'PATCH',
      url: '/api/config',
      payload: { mode: 'delay', delayMs: 80 },
    });
    const t0 = Date.now();
    const delayRes = await app.inject({
      method: 'POST',
      url: '/webhook',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ delayed: true }),
    });
    expect(delayRes.statusCode).toBe(200);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(70);
  });

  it('records timeout mode requests and times out when bound to HTTP', async () => {
    await app.inject({
      method: 'PATCH',
      url: '/api/config',
      payload: { mode: 'timeout' },
    });

    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 150);

    await expect(
      fetch(`${address}/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ timeoutTest: true }),
        signal: controller.signal,
      }),
    ).rejects.toThrow();
    clearTimeout(timer);

    const list = (await app.inject({ method: 'GET', url: '/api/requests' })).json().items;
    expect(list).toHaveLength(1);
    expect(list[0].simulatedStatus).toBe('timeout');
  });

  it('handles concurrent requests and persists state across receiver restarts', async () => {
    await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        app.inject({
          method: 'POST',
          url: '/webhook',
          headers: {
            'content-type': 'application/json',
            'x-relaybox-delivery-id': `del_c_${idx}`,
          },
          payload: JSON.stringify({ idx }),
        }),
      ),
    );

    await app.inject({
      method: 'PATCH',
      url: '/api/config',
      payload: { mode: '503', signingSecret: 'whsec_persisted' },
    });
    await app.close();

    // Restart receiver pointing at the same dataDir
    const restarted = await buildReceiverApp({ dataDir: tempDir, logger: false });
    app = restarted.app;

    const cfg = (await app.inject({ method: 'GET', url: '/api/config' })).json();
    expect(cfg.mode).toBe('503');
    expect(cfg.signingSecret).toBe('whsec_persisted');

    const items = (await app.inject({ method: 'GET', url: '/api/requests' })).json().items;
    expect(items).toHaveLength(10);
  });
});
