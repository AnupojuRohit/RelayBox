import type { FastifyInstance } from 'fastify';
import { eventIdParamSchema, ingestEventSchema } from './events.schemas.js';
import { getEventById, ingestEvent, type EventsServiceDeps } from './events.service.js';

export async function registerEventRoutes(
  app: FastifyInstance,
  deps: EventsServiceDeps,
): Promise<void> {
  app.post('/events', async (request, reply) => {
    const headerKey = request.headers['idempotency-key'];
    const normalizedHeaderKey =
      typeof headerKey === 'string' && headerKey.trim().length > 0 ? headerKey.trim() : undefined;

    const body = ingestEventSchema.parse(request.body);
    const idempotencyKey = body.idempotencyKey ?? normalizedHeaderKey;

    const result = await ingestEvent(deps, {
      ...body,
      ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
    });

    return reply.status(result.deduplicated ? 200 : 202).send(result);
  });

  app.get('/events/:id', async (request, reply) => {
    const { id } = eventIdParamSchema.parse(request.params);
    const event = await getEventById(deps, id);
    return reply.status(200).send(event);
  });
}
