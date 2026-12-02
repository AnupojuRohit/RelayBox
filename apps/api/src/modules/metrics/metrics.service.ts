import { DeliveryStatus, type PrismaClient } from '@prisma/client';
import { checkDatabaseConnection } from '../../db.js';
import type { MetricsWindow } from './metrics.schemas.js';

export interface MetricsServiceDeps {
  prisma: PrismaClient;
}

function getWindowStart(window: MetricsWindow, now = new Date()): Date {
  const ms =
    window === '1h'
      ? 60 * 60 * 1000
      : window === '24h'
        ? 24 * 60 * 60 * 1000
        : 7 * 24 * 60 * 60 * 1000;
  return new Date(now.getTime() - ms);
}

export async function getDashboardMetrics(
  deps: MetricsServiceDeps,
  window: MetricsWindow,
) {
  const since = getWindowStart(window);
  const truncUnit = window === '7d' ? 'day' : window === '24h' ? 'hour' : 'minute';

  const [
    totalEvents,
    deliveryGroups,
    retryableDeliveries,
    activeDestinations,
    totalAttempts,
    avgLatencyRows,
    failureGroups,
    recentFailures,
    timeSeriesRows,
  ] = await Promise.all([
    deps.prisma.event.count({
      where: { createdAt: { gte: since } },
    }),
    deps.prisma.delivery.groupBy({
      by: ['status'],
      where: { createdAt: { gte: since } },
      _count: { _all: true },
    }),
    deps.prisma.delivery.count({
      where: {
        createdAt: { gte: since },
        status: DeliveryStatus.FAILED,
      },
    }),
    deps.prisma.destination.count({
      where: { isActive: true, deletedAt: null },
    }),
    deps.prisma.deliveryAttempt.count({
      where: { startedAt: { gte: since } },
    }),
    deps.prisma.$queryRaw<Array<{ avg_ms: number | null }>>`
      SELECT ROUND(AVG(duration_ms))::int AS avg_ms
      FROM delivery_attempts
      WHERE started_at >= ${since}
        AND http_status IS NOT NULL
    `,
    deps.prisma.deliveryAttempt.groupBy({
      by: ['errorCode'],
      where: {
        startedAt: { gte: since },
        errorCode: { not: null },
      },
      _count: { _all: true },
      orderBy: { _count: { errorCode: 'desc' } },
    }),
    deps.prisma.delivery.findMany({
      where: {
        status: DeliveryStatus.FAILED,
      },
      orderBy: { updatedAt: 'desc' },
      take: 10,
      include: {
        event: {
          select: { id: true, type: true, createdAt: true },
        },
        destination: {
          select: { id: true, name: true, url: true },
        },
      },
    }),
    deps.prisma.$queryRaw<
      Array<{
        bucket: Date;
        succeeded: bigint;
        failed: bigint;
        pending: bigint;
      }>
    >`
      SELECT
        date_trunc(${truncUnit}, created_at) AS bucket,
        COUNT(*) FILTER (WHERE status = 'SUCCEEDED'::"DeliveryStatus") AS succeeded,
        COUNT(*) FILTER (WHERE status = 'FAILED'::"DeliveryStatus") AS failed,
        COUNT(*) FILTER (WHERE status IN ('PENDING'::"DeliveryStatus", 'PROCESSING'::"DeliveryStatus")) AS pending
      FROM deliveries
      WHERE created_at >= ${since}
      GROUP BY bucket
      ORDER BY bucket ASC
    `,
  ]);

  const counts = {
    SUCCEEDED: 0,
    FAILED: 0,
    PENDING: 0,
    PROCESSING: 0,
  };

  for (const row of deliveryGroups) {
    counts[row.status] = row._count._all;
  }

  const totalDeliveries =
    counts.SUCCEEDED + counts.FAILED + counts.PENDING + counts.PROCESSING;
  const terminalDeliveries = counts.SUCCEEDED + counts.FAILED;
  const successRate =
    terminalDeliveries > 0
      ? Number(((counts.SUCCEEDED / terminalDeliveries) * 100).toFixed(1))
      : null;

  return {
    window,
    since: since.toISOString(),
    summary: {
      totalEvents,
      totalDeliveries,
      succeededDeliveries: counts.SUCCEEDED,
      failedDeliveries: counts.FAILED,
      pendingDeliveries: counts.PENDING,
      processingDeliveries: counts.PROCESSING,
      retryableDeliveries,
      activeDestinations,
      totalAttempts,
      successRate,
      avgLatencyMs: avgLatencyRows[0]?.avg_ms ?? null,
    },
    timeSeries: timeSeriesRows.map((r) => ({
      bucket: r.bucket.toISOString(),
      succeeded: Number(r.succeeded),
      failed: Number(r.failed),
      pending: Number(r.pending),
    })),
    failureBreakdown: failureGroups.map((g) => ({
      errorCode: g.errorCode ?? 'UNKNOWN',
      count: g._count._all,
    })),
    recentFailures,
  };
}

export async function getSystemHealth(
  deps: MetricsServiceDeps,
  staleThresholdMs = 30_000,
) {
  let dbConnected = false;
  try {
    await checkDatabaseConnection(deps.prisma);
    dbConnected = true;
  } catch {
    dbConnected = false;
  }

  if (!dbConnected) {
    return {
      status: 'degraded' as const,
      api: 'healthy' as const,
      database: 'disconnected' as const,
      worker: {
        status: 'unknown' as const,
        activeWorkers: 0,
        workers: [],
      },
      checkedAt: new Date().toISOString(),
    };
  }

  const cutoff = new Date(Date.now() - staleThresholdMs);
  const workers = await deps.prisma.workerHeartbeat.findMany({
    orderBy: { lastHeartbeatAt: 'desc' },
    take: 10,
  });

  const activeWorkers = workers.filter(
    (w) => w.status === 'ACTIVE' && w.lastHeartbeatAt >= cutoff,
  );

  const workerStatus =
    activeWorkers.length > 0
      ? ('healthy' as const)
      : workers.length > 0
        ? ('unavailable' as const)
        : ('unavailable' as const);

  return {
    status: activeWorkers.length > 0 ? ('healthy' as const) : ('degraded' as const),
    api: 'healthy' as const,
    database: 'connected' as const,
    worker: {
      status: workerStatus,
      activeWorkers: activeWorkers.length,
      workers: workers.map((w) => ({
        id: w.id,
        status: w.status,
        isLive: w.status === 'ACTIVE' && w.lastHeartbeatAt >= cutoff,
        startedAt: w.startedAt.toISOString(),
        lastHeartbeatAt: w.lastHeartbeatAt.toISOString(),
        pollIntervalMs: w.pollIntervalMs,
        processedCount: w.processedCount,
        concurrency: w.concurrency,
        activeCount: w.activeCount,
        failedCount: w.failedCount,
      })),
    },
    checkedAt: new Date().toISOString(),
  };
}
