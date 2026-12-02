import { PrismaClient } from '@prisma/client';
import { env } from './env.js';

function resolveDatabaseUrl(): string {
  if (env.NODE_ENV !== 'test') return env.DATABASE_URL;
  const configured = process.env.TEST_DATABASE_URL;
  const developmentDatabase = new URL(env.DATABASE_URL).pathname.replace(/^\//, '').split('/')[0] ?? '';
  const url = configured ?? (developmentDatabase.endsWith('_test')
    ? env.DATABASE_URL
    : env.DATABASE_URL.replace(/\/([^/?]+)(\?[^#]*)?$/, (_match, database: string, query = '') => `/${database}_test${query}`));
  const databaseName = new URL(url).pathname.replace(/^\//, '').split('/')[0];
  if (!databaseName?.endsWith('_test')) {
    throw new Error('Tests require a database whose name ends in _test; set TEST_DATABASE_URL explicitly');
  }
  return url;
}

export const prisma = new PrismaClient({
  datasources: {
    db: {
      url: resolveDatabaseUrl(),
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
