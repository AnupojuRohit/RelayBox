import { prisma } from './db.js';
import { env } from './env.js';
import { DeliveryWorker } from './modules/deliveries/delivery-worker.js';

async function startWorker(): Promise<void> {
  const worker = new DeliveryWorker({
    prisma,
    pollIntervalMs: env.WORKER_POLL_INTERVAL_MS,
    batchSize: env.WORKER_BATCH_SIZE,
    concurrency: env.WORKER_CONCURRENCY,
    leaseTimeoutMs: env.WORKER_LEASE_TIMEOUT_MS,
    httpTimeoutMs: env.DELIVERY_HTTP_TIMEOUT_MS,
    baseRetryDelayMs: env.DELIVERY_BASE_RETRY_DELAY_MS,
    heartbeatIntervalMs: env.WORKER_HEARTBEAT_INTERVAL_MS,
    urlSecurity: {
      allowPrivateNetworks: env.ALLOW_PRIVATE_DESTINATIONS,
    },
  });

  const shutdown = async (signal: string) => {
    console.info(JSON.stringify({ msg: 'Shutting down RelayBox worker', signal }));
    await worker.stop();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  worker.start();
}

void startWorker();
