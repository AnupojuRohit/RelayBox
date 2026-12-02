import type { FastifyInstance } from 'fastify';
import {
  createDestinationSchema,
  destinationIdParamSchema,
  listDestinationsQuerySchema,
  updateDestinationSchema,
} from './destinations.schemas.js';
import {
  createDestination,
  deleteDestination,
  getDestinationById,
  listDestinations,
  resetDestinationCircuit,
  testDestination,
  updateDestination,
  type DestinationsServiceDeps,
} from './destinations.service.js';

export async function registerDestinationRoutes(
  app: FastifyInstance,
  deps: DestinationsServiceDeps,
): Promise<void> {
  app.post('/destinations', async (request, reply) => {
    const input = createDestinationSchema.parse(request.body);
    const created = await createDestination(deps, input);
    return reply.status(201).send(created);
  });

  app.get('/destinations', async (request, reply) => {
    const query = listDestinationsQuerySchema.parse(request.query);
    const result = await listDestinations(deps, query);
    return reply.status(200).send(result);
  });

  app.get('/destinations/:id', async (request, reply) => {
    const { id } = destinationIdParamSchema.parse(request.params);
    const destination = await getDestinationById(deps, id);
    return reply.status(200).send(destination);
  });

  app.patch('/destinations/:id', async (request, reply) => {
    const { id } = destinationIdParamSchema.parse(request.params);
    const input = updateDestinationSchema.parse(request.body);
    const updated = await updateDestination(deps, id, input);
    return reply.status(200).send(updated);
  });

  app.delete('/destinations/:id', async (request, reply) => {
    const { id } = destinationIdParamSchema.parse(request.params);
    const result = await deleteDestination(deps, id);
    return reply.status(200).send(result);
  });

  app.post('/destinations/:id/test', async (request, reply) => {
    const { id } = destinationIdParamSchema.parse(request.params);
    const result = await testDestination(deps, id);
    return reply.status(200).send(result);
  });

  app.post('/destinations/:id/circuit/reset', async (request, reply) => {
    const { id } = destinationIdParamSchema.parse(request.params);
    const updated = await resetDestinationCircuit(deps, id);
    return reply.status(200).send(updated);
  });
}
