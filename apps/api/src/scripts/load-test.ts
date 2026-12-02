import { prisma, waitForDatabase } from '../db.js';
import { DeliveryWorker } from '../modules/deliveries/delivery-worker.js';

type ScenarioName =
  | 'normal'
  | 'slow'
  | 'rate-limit'
  | 'noisy'
  | 'mixed'
  | 'interruption';

interface LoadTestConfig {
  scenario: ScenarioName | 'all';
  apiUrl: string;
  receiverUrl: string;
  eventCount: number;
  destinations: number;
  submissionConcurrency: number;
  workerConcurrency: number;
  rateLimit: number;
  durationMs: number;
  apiKey: string;
}

let loadTestApiKey = '';

function parseArgs(argv: string[]): LoadTestConfig {
  const getArg = (flag: string, fallback: string): string => {
    const idx = argv.indexOf(flag);
    return idx >= 0 && argv[idx + 1] ? argv[idx + 1]! : fallback;
  };

  return {
    scenario: getArg('--scenario', 'all') as ScenarioName | 'all',
    apiUrl: getArg('--api-url', 'http://127.0.0.1:3000').replace(/\/$/, ''),
    receiverUrl: getArg('--receiver-url', 'http://127.0.0.1:4000').replace(/\/$/, ''),
    eventCount: Number(getArg('--events', '30')),
    destinations: Number(getArg('--destinations', '3')),
    submissionConcurrency: Number(getArg('--concurrency', '5')),
    workerConcurrency: Number(getArg('--worker-concurrency', '5')),
    rateLimit: Number(getArg('--rate-limit', '6')),
    durationMs: Number(getArg('--duration-ms', '30000')),
    apiKey: getArg('--api-key', process.env.RELAYBOX_API_KEY ?? ''),
  };
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[idx] ?? null;
}

function summarizeLatencies(values: number[]) {
  if (values.length === 0) {
    return { count: 0, min: null, median: null, p95: null, max: null };
  }
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    min: sorted[0]!,
    median: percentile(sorted, 50),
    p95: sorted.length >= 10 ? percentile(sorted, 95) : null,
    max: sorted[sorted.length - 1]!,
  };
}

async function apiJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(url.includes('/api/config') ? {} : { Authorization: `Bearer ${loadTestApiKey}` }),
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`HTTP ${res.status} from ${url}: ${txt}`);
  }
  return (await res.json()) as T;
}

async function submitEventsConcurrently(
  apiUrl: string,
  count: number,
  concurrency: number,
  eventType: string,
): Promise<{
  submitted: number;
  accepted: number;
  eventIds: string[];
  ingestionLatenciesMs: number[];
}> {
  let nextIdx = 0;
  let accepted = 0;
  const eventIds: string[] = [];
  const ingestionLatenciesMs: number[] = [];

  await Promise.all(
    Array.from({ length: Math.min(concurrency, count) }, async () => {
      while (true) {
        const idx = nextIdx++;
        if (idx >= count) break;
        const t0 = Date.now();
        try {
          const res = await apiJson<{ event: { id: string } }>(`${apiUrl}/events`, {
            method: 'POST',
            body: JSON.stringify({
              type: eventType,
              payload: { seq: idx, ts: t0 },
            }),
          });
          accepted += 1;
          eventIds.push(res.event.id);
        } finally {
          ingestionLatenciesMs.push(Date.now() - t0);
        }
      }
    }),
  );

  return { submitted: count, accepted, eventIds, ingestionLatenciesMs };
}

async function runScenario(scenario: ScenarioName, cfg: LoadTestConfig) {
  const startedAt = Date.now();
  const createdDestIds: string[] = [];

  // Configure receiver mode
  if (scenario === 'slow') {
    await apiJson(`${cfg.receiverUrl}/api/config`, {
      method: 'PATCH',
      body: JSON.stringify({ mode: 'delay', delayMs: 250 }),
    });
  } else {
    await apiJson(`${cfg.receiverUrl}/api/config`, {
      method: 'PATCH',
      body: JSON.stringify({ mode: '200', delayMs: 0 }),
    });
  }

  // Register destinations
  const destCount = scenario === 'noisy' ? 2 : scenario === 'rate-limit' ? 1 : cfg.destinations;
  for (let i = 0; i < destCount; i++) {
    const dest = await apiJson<{ id: string }>(`${cfg.apiUrl}/destinations`, {
      method: 'POST',
      body: JSON.stringify({
        name: `lt-${scenario}-${i}`,
        url: `${cfg.receiverUrl}/webhook`,
        rateLimitRequestsPerMinute: scenario === 'rate-limit' ? cfg.rateLimit : null,
        circuitFailureThreshold: 100,
      }),
    });
    createdDestIds.push(dest.id);
  }

  const worker = new DeliveryWorker({
    prisma,
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    workerId: `lt-worker-${scenario}`,
    pollIntervalMs: 100,
    batchSize: 20,
    concurrency: cfg.workerConcurrency,
    baseRetryDelayMs: 100,
    httpTimeoutMs: 1000,
    leaseTimeoutMs: 1000,
    urlSecurity: { allowPrivateNetworks: true },
  });

  const maxObservedConcurrency = () => worker.maxActiveCountValue;

  let submissionResult;
  const submissionStartedAt = Date.now();
  let ingestionDurationMs = 0;
  try {
    if (scenario === 'noisy') {
      // Flood first destination by temporarily disabling second, then enabling second
      await apiJson(`${cfg.apiUrl}/destinations/${createdDestIds[1]}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: false }),
      });
      const noisySub = await submitEventsConcurrently(
        cfg.apiUrl,
        Math.max(20, cfg.eventCount),
        cfg.submissionConcurrency,
        'lt.noisy',
      );
      await apiJson(`${cfg.apiUrl}/destinations/${createdDestIds[1]}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: true }),
      });
      const smallSub = await submitEventsConcurrently(
        cfg.apiUrl,
        3,
        1,
        'lt.small',
      );
      submissionResult = {
        submitted: noisySub.submitted + smallSub.submitted,
        accepted: noisySub.accepted + smallSub.accepted,
        eventIds: [...noisySub.eventIds, ...smallSub.eventIds],
        ingestionLatenciesMs: [
          ...noisySub.ingestionLatenciesMs,
          ...smallSub.ingestionLatenciesMs,
        ],
      };
    } else {
      submissionResult = await submitEventsConcurrently(
        cfg.apiUrl,
        cfg.eventCount,
        cfg.submissionConcurrency,
        `lt.${scenario}`,
      );
    }

    ingestionDurationMs = Date.now() - submissionStartedAt;

    if (scenario === 'interruption') {
      const { claimPendingDeliveries } = await import('../modules/deliveries/delivery-claimer.js');
      await claimPendingDeliveries(prisma, `crashed-${Date.now()}`, 20, 1000);
      await prisma.delivery.updateMany({
        where: { eventId: { in: submissionResult.eventIds }, status: 'PROCESSING' },
        data: { lockedAt: new Date(Date.now() - 1100) },
      });
    }

    worker.start();

    if (scenario === 'mixed') {
      const modes = ['200', '500', '503', '429', '400', '200'] as const;
      for (const m of modes) {
        await apiJson(`${cfg.receiverUrl}/api/config`, {
          method: 'PATCH',
          body: JSON.stringify({ mode: m }),
        });
        await new Promise((r) => setTimeout(r, 250));
      }
      await apiJson(`${cfg.receiverUrl}/api/config`, {
        method: 'PATCH',
        body: JSON.stringify({ mode: '200' }),
      });
    }

    const deadline = Date.now() + cfg.durationMs;
    while (Date.now() < deadline) {
      const remaining = await prisma.delivery.count({
        where: {
          eventId: { in: submissionResult.eventIds },
          status: { in: ['PENDING', 'PROCESSING'] },
        },
      });
      if (remaining === 0) break;
      await new Promise((r) => setTimeout(r, 150));
    }
  } finally {
    await worker.stop();
    for (const id of createdDestIds) {
      await apiJson(`${cfg.apiUrl}/destinations/${id}`, { method: 'DELETE' }).catch(() => {});
    }
  }

  const deliveries = await prisma.delivery.findMany({
    where: { eventId: { in: submissionResult.eventIds } },
    include: { attempts: true },
  });
  ingestionDurationMs = Math.max(1, ingestionDurationMs);

  const totalTimeMs = Date.now() - startedAt;
  const successful = deliveries.filter((d) => d.status === 'SUCCEEDED');
  const failed = deliveries.filter((d) => d.status === 'FAILED');
  const retryAttempts = deliveries.reduce(
    (sum, d) => sum + Math.max(0, d.attemptCount - 1),
    0,
  );
  const rateLimitDelays = deliveries.reduce((sum, d) => sum + d.rateLimitDelayCount, 0);
  const deliveryLatenciesMs = deliveries
    .filter((d) => d.completedAt !== null)
    .map((d) => d.completedAt!.getTime() - d.createdAt.getTime());

  const perDestinationCounts: Record<string, number> = {};
  for (const d of deliveries) {
    perDestinationCounts[d.destinationId] = (perDestinationCounts[d.destinationId] ?? 0) + 1;
  }

  return {
    scenario,
    submittedEvents: submissionResult.submitted,
    acceptedEvents: submissionResult.accepted,
    createdDeliveries: deliveries.length,
    successfulDeliveries: successful.length,
    failedDeliveries: failed.length,
    retryAttempts,
    rateLimitDelays,
    incompleteDeliveries: deliveries.filter((d) => d.status === 'PENDING' || d.status === 'PROCESSING').length,
    ingestionLatencyMs: summarizeLatencies(submissionResult.ingestionLatenciesMs),
    deliveryLatencyMs: summarizeLatencies(deliveryLatenciesMs),
    eventIngestionThroughputPerSec: Number(
      ((submissionResult.accepted / Math.max(1, ingestionDurationMs)) * 1000).toFixed(2),
    ),
    deliveryThroughputPerSec: Number(
      (((successful.length + failed.length) / Math.max(1, totalTimeMs)) * 1000).toFixed(2),
    ),
    maxObservedWorkerConcurrency: maxObservedConcurrency(),
    perDestinationDeliveryCounts: perDestinationCounts,
    totalExecutionTimeMs: totalTimeMs,
  };
}

async function main() {
  const cfg = parseArgs(process.argv.slice(2));
  if (!cfg.apiKey) throw new Error('Set RELAYBOX_API_KEY or pass --api-key with events:write and destinations:write scopes');
  loadTestApiKey = cfg.apiKey;
  await waitForDatabase(prisma, 10_000, 500);

  const scenarios: ScenarioName[] =
    cfg.scenario === 'all'
      ? ['normal', 'slow', 'rate-limit', 'noisy', 'mixed', 'interruption']
      : [cfg.scenario];

  const results = [];
  for (const s of scenarios) {
    const res = await runScenario(s, cfg);
    results.push(res);
  }

  const { apiKey: _apiKey, ...safeConfig } = cfg;
  console.log(JSON.stringify({ config: safeConfig, results }, null, 2));
  await prisma.$disconnect();
}

void main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
