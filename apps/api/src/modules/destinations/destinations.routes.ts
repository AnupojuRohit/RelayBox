import type { FastifyInstance } from 'fastify';
import type { AuthContext } from '../auth/auth.js';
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
  auth: AuthContext,
): Promise<void> {
  app.post('/destinations', { preHandler: auth.requireScope('destinations:write') }, async (request, reply) => {
    const input = createDestinationSchema.parse(request.body);
    const created = await createDestination(deps, input);
    return reply.status(201).send(created);
  });

  app.get('/destinations', { preHandler: auth.requireScope('destinations:read') }, async (request, reply) => {
    const query = listDestinationsQuerySchema.parse(request.query);
    const result = await listDestinations(deps, query);
    return reply.status(200).send(result);
  });

  app.get('/destinations/:id', { preHandler: auth.requireScope('destinations:read') }, async (request, reply) => {
    const { id } = destinationIdParamSchema.parse(request.params);
    const destination = await getDestinationById(deps, id);
    return reply.status(200).send(destination);
  });

  app.patch('/destinations/:id', { preHandler: auth.requireScope('destinations:write') }, async (request, reply) => {
    const { id } = destinationIdParamSchema.parse(request.params);
    const input = updateDestinationSchema.parse(request.body);
    const updated = await updateDestination(deps, id, input);
    return reply.status(200).send(updated);
  });

  app.delete('/destinations/:id', { preHandler: auth.requireScope('destinations:write') }, async (request, reply) => {
    const { id } = destinationIdParamSchema.parse(request.params);
    const result = await deleteDestination(deps, id);
    return reply.status(200).send(result);
  });

  app.post('/destinations/:id/test', { preHandler: auth.requireScope('destinations:write') }, async (request, reply) => {
    const { id } = destinationIdParamSchema.parse(request.params);
    const result = await testDestination(deps, id);
    return reply.status(200).send(result);
  });

  app.post('/destinations/:id/circuit/reset', { preHandler: auth.requireScope('destinations:write') }, async (request, reply) => {
    const { id } = destinationIdParamSchema.parse(request.params);
    const updated = await resetDestinationCircuit(deps, id);
    return reply.status(200).send(updated);
  });
}
