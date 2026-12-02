import type { FastifyInstance } from 'fastify';
import type { AuthContext } from '../auth/auth.js';
import {
  eventIdParamSchema,
  ingestEventSchema,
  listEventsQuerySchema,
  replayEventSchema,
} from './events.schemas.js';
import {
  getEventById,
  ingestEvent,
  listEvents,
  replayEvent,
  type EventsServiceDeps,
} from './events.service.js';

export async function registerEventRoutes(
  app: FastifyInstance,
  deps: EventsServiceDeps,
  auth: AuthContext,
): Promise<void> {
  app.get('/events', { preHandler: auth.requireScope('events:read') }, async (request, reply) => {
    const query = listEventsQuerySchema.parse(request.query);
    const result = await listEvents(deps, query);
    return reply.status(200).send(result);
  });

  app.post('/events', { preHandler: auth.requireScope('events:write') }, async (request, reply) => {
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

  app.get('/events/:id', { preHandler: auth.requireScope('events:read') }, async (request, reply) => {
    const { id } = eventIdParamSchema.parse(request.params);
    const event = await getEventById(deps, id);
    return reply.status(200).send(event);
  });

  app.post('/events/:id/replay', { preHandler: auth.requireScope('events:write') }, async (request, reply) => {
    const { id } = eventIdParamSchema.parse(request.params);
    const body = replayEventSchema.parse(request.body ?? {});
    const result = await replayEvent(deps, id, body);
    return reply.status(202).send(result);
  });
}
