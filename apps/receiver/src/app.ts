import crypto from 'node:crypto';
import path from 'node:path';
import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import { verifyRelayBoxSignature } from './signature.js';
import { ReceiverStore } from './store.js';
import { getReceiverHtml } from './ui.js';

const updateConfigSchema = z.object({
  mode: z.enum(['200', '400', '429', '500', '503', 'delay', 'timeout']).optional(),
  delayMs: z.number().int().min(0).max(30000).optional(),
  signingSecret: z.string().max(256).optional(),
});

export interface BuildReceiverOptions {
  dataDir?: string;
  logger?: boolean;
}

export async function buildReceiverApp(
  options: BuildReceiverOptions = {},
): Promise<{ app: FastifyInstance; store: ReceiverStore }> {
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: process.env.RECEIVER_LOG_LEVEL ?? 'info',
            base: { service: 'relaybox-receiver' },
            serializers: {
              req(request) {
                return {
                  method: request.method,
                  url: request.url,
                  requestId: request.id,
                };
              },
            },
          },
  });

  app.addHook('onRequest', async (request, reply) => {
    const requestId =
      typeof request.headers['x-relaybox-request-id'] === 'string'
        ? request.headers['x-relaybox-request-id']
        : request.id;
    reply.header('x-relaybox-request-id', requestId);
  });

  await app.register(cors, {
    origin: ['http://localhost:3001', 'http://127.0.0.1:3001', 'http://localhost:4000', 'http://127.0.0.1:4000'],
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  // Preserve exact raw JSON string so HMAC-SHA256 verification matches the wire bytes
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'string' },
    (_req, body, done) => {
      done(null, body);
    },
  );

  const dataDir = options.dataDir ?? path.resolve(process.cwd(), 'data');
  const store = new ReceiverStore(dataDir);

  app.get('/health', async () => ({
    status: 'ok',
    service: 'relaybox-receiver',
  }));

  app.get('/', async (_request, reply) => {
    return reply.type('text/html; charset=utf-8').send(getReceiverHtml());
  });

  app.get('/api/config', async () => store.getConfig());

  app.patch('/api/config', async (request, reply) => {
    const rawBody =
      typeof request.body === 'string' ? JSON.parse(request.body) : request.body;
    const parsed = updateConfigSchema.parse(rawBody);
    return reply.status(200).send(store.updateConfig(parsed));
  });

  app.get('/api/requests', async () => ({
    items: store.getRequests(),
  }));

  app.delete('/api/requests', async (_request, reply) => {
    store.clearRequests();
    return reply.status(200).send({ cleared: true });
  });

  app.post('/webhook', async (request, reply) => {
    const rawBody = typeof request.body === 'string' ? request.body : JSON.stringify(request.body ?? {});
    let parsedBody: unknown = rawBody;
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      parsedBody = rawBody;
    }

    const cfg = store.getConfig();
    const sigHeader = request.headers['x-relaybox-signature'];
    const sigResult = verifyRelayBoxSignature(
      cfg.signingSecret,
      typeof sigHeader === 'string' ? sigHeader : undefined,
      rawBody,
    );

    const simulatedStatus: number | 'timeout' =
      cfg.mode === 'timeout'
        ? 'timeout'
        : cfg.mode === 'delay' || cfg.mode === '200'
          ? 200
          : Number(cfg.mode);

    store.addRequest({
      id: `rcvd_${crypto.randomBytes(8).toString('hex')}`,
      receivedAt: new Date().toISOString(),
      method: request.method,
      path: request.url,
      headers: request.headers,
      rawBody,
      parsedBody,
      deliveryId:
        typeof request.headers['x-relaybox-delivery-id'] === 'string'
          ? request.headers['x-relaybox-delivery-id']
          : null,
      eventId:
        typeof request.headers['x-relaybox-event-id'] === 'string'
          ? request.headers['x-relaybox-event-id']
          : null,
      eventType:
        typeof request.headers['x-relaybox-event-type'] === 'string'
          ? request.headers['x-relaybox-event-type']
          : null,
      attempt:
        typeof request.headers['x-relaybox-attempt'] === 'string'
          ? request.headers['x-relaybox-attempt']
          : null,
      signatureStatus: sigResult.status,
      signatureReason: sigResult.reason,
      simulatedStatus,
    });

    if (cfg.mode === 'timeout') {
      // Intentionally hold connection open past typical webhook timeout (max 35s)
      await new Promise((r) => setTimeout(r, 35_000));
      return reply.status(504).send({ error: 'Simulated timeout' });
    }

    if (cfg.mode === 'delay') {
      await new Promise((r) => setTimeout(r, cfg.delayMs));
      return reply.status(200).send({ ok: true, delayedMs: cfg.delayMs });
    }

    const statusCode = Number(cfg.mode);
    if (statusCode >= 400) {
      return reply.status(statusCode).send({
        error: `Simulated HTTP ${statusCode} from RelayBox local receiver`,
      });
    }

    return reply.status(200).send({
      ok: true,
      signatureStatus: sigResult.status,
    });
  });

  return { app, store };
}
