import { buildApp } from './app.js';
import { prisma, waitForDatabase } from './db.js';
import { env } from './env.js';

async function start(): Promise<void> {
  const app = await buildApp();

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down RelayBox API');
    try {
      await app.close();
      await prisma.$disconnect();
      process.exit(0);
    } catch (error) {
      app.log.error({ err: error }, 'Error during shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await waitForDatabase(prisma);
    await app.listen({ port: env.PORT, host: env.HOST });
    app.log.info({ port: env.PORT, host: env.HOST }, 'RelayBox API listening');
  } catch (error) {
    app.log.error({ err: error }, 'Failed to start RelayBox API');
    await prisma.$disconnect();
    process.exit(1);
  }
}

void start();
