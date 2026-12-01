import type { FastifyInstance } from 'fastify';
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
): Promise<void> {
  app.get('/deliveries', async (request, reply) => {
    const query = listDeliveriesQuerySchema.parse(request.query);
    const result = await listDeliveries(deps, query);
    return reply.status(200).send(result);
  });

  app.get('/deliveries/:id', async (request, reply) => {
    const { id } = deliveryIdParamSchema.parse(request.params);
    const delivery = await getDeliveryById(deps, id);
    return reply.status(200).send(delivery);
  });

  app.post('/deliveries/:id/retry', async (request, reply) => {
    const { id } = deliveryIdParamSchema.parse(request.params);
    const delivery = await retryDelivery(deps, id);
    return reply.status(202).send(delivery);
  });
}
