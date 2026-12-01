import { buildReceiverApp } from './app.js';

const PORT = Number(process.env.RECEIVER_PORT ?? 4000);
const HOST = process.env.RECEIVER_HOST ?? '0.0.0.0';

async function start(): Promise<void> {
  const { app } = await buildReceiverApp();

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  await app.listen({ port: PORT, host: HOST });
}

void start();
