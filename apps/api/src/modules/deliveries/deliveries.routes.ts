import type { FastifyInstance } from 'fastify';
import type { AuthContext } from '../auth/auth.js';
import { deliveryIdParamSchema, listDeliveriesQuerySchema } from './deliveries.schemas.js';
import {
  getDeliveryById,
  listDeliveries,
  retryDelivery,
  type DeliveriesServiceDeps,
} from './deliveries.service.js';

export async function registerDeliveryRoutes(
  app: FastifyInstance,
  deps: DeliveriesServiceDeps,
  auth: AuthContext,
): Promise<void> {
  app.get('/deliveries', { preHandler: auth.requireScope('deliveries:read') }, async (request, reply) => {
    const query = listDeliveriesQuerySchema.parse(request.query);
    const result = await listDeliveries(deps, query);
    return reply.status(200).send(result);
  });

  app.get('/deliveries/:id', { preHandler: auth.requireScope('deliveries:read') }, async (request, reply) => {
    const { id } = deliveryIdParamSchema.parse(request.params);
    const delivery = await getDeliveryById(deps, id);
    return reply.status(200).send(delivery);
  });

  app.post('/deliveries/:id/retry', { preHandler: auth.requireScope('deliveries:write') }, async (request, reply) => {
    const { id } = deliveryIdParamSchema.parse(request.params);
    const delivery = await retryDelivery(deps, id);
    return reply.status(202).send(delivery);
  });
}
