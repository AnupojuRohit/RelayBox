import { buildReceiverApp } from './app.js';

const portRaw = process.env.RECEIVER_PORT ?? '4000';
const host = process.env.RECEIVER_HOST ?? '127.0.0.1';
const port = Number(portRaw);

if (!/^\d+$/.test(portRaw) || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Invalid RECEIVER_PORT "${portRaw}"`);
}
if (!host.trim()) {
  throw new Error('RECEIVER_HOST must not be empty');
}

async function start(): Promise<void> {
  const { app } = await buildReceiverApp();

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  app.log.info({ port, host, service: 'relaybox-receiver' }, 'RelayBox receiver listening');
  await app.listen({ port, host });
}

void start();
