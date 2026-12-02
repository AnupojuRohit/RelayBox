import { PrismaClient } from '@prisma/client';
import { env } from './env.js';

export const prisma = new PrismaClient({
  datasources: {
    db: {
      url: env.DATABASE_URL,
    },
  },
  log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});

export async function checkDatabaseConnection(client: PrismaClient = prisma): Promise<void> {
  await client.$queryRaw`SELECT 1`;
}

export async function waitForDatabase(
  client: PrismaClient = prisma,
  timeoutMs = 30_000,
  intervalMs = 500,
): Promise<void> {
  const startedAt = Date.now();
  let lastError: unknown;
  while (Date.now() - startedAt < timeoutMs) {
    try {
      await checkDatabaseConnection(client);
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }
  throw lastError instanceof Error
    ? new Error(`PostgreSQL was not ready within ${timeoutMs}ms: ${lastError.message}`)
    : new Error(`PostgreSQL was not ready within ${timeoutMs}ms`);
}
