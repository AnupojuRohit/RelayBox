import crypto from 'node:crypto';
import { DeliveryStatus, type PrismaClient } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';
import type { UrlSecurityOptions } from '../../lib/url-security.js';
import {
  recordCircuitBreakerFailure,
  recordCircuitBreakerSuccess,
  releaseCircuitBreakerProbeSlot,
  reserveCircuitBreakerSlot,
} from './circuit-breaker.js';
import {
  claimPendingDeliveries,
  recoverStaleDeliveries,
  reserveDestinationRateLimit,
  type ClaimedDelivery,
} from './delivery-claimer.js';
import { sendWebhookHttpRequest } from './http-sender.js';
import {
  assertValidStatusTransition,
  computeBackoffDelayMs,
  isRetryableOutcome,
} from './retry-policy.js';

export interface DeliveryWorkerOptions {
  prisma: PrismaClient;
  logger?: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error' | 'debug'>;
  workerId?: string;
  pollIntervalMs?: number;
  batchSize?: number;
  concurrency?: number;
  leaseTimeoutMs?: number;
  httpTimeoutMs?: number;
  baseRetryDelayMs?: number;
  heartbeatIntervalMs?: number;
  urlSecurity?: UrlSecurityOptions;
}

export interface WorkerTickResult {
  recovered: number;
  claimed: number;
  succeeded: number;
  retried: number;
  failed: number;
  rateLimitDelayed: number;
  circuitDelayed: number;
}

export class DeliveryWorker {
  private readonly prisma: PrismaClient;
  private readonly logger: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error' | 'debug'>;
  private readonly workerId: string;
  private readonly pollIntervalMs: number;
  private readonly batchSize: number;
  private readonly concurrency: number;
  private readonly leaseTimeoutMs: number;
  private readonly httpTimeoutMs: number;
  private readonly baseRetryDelayMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly urlSecurity: UrlSecurityOptions | undefined;

  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private inFlightPromise: Promise<unknown> | null = null;
  private processedCount = 0;
  private lastHeartbeatAtMs = 0;
  private activeCount = 0;
  private maxActiveCount = 0;
  private failedCount = 0;

  public get workerIdValue(): string {
    return this.workerId;
  }

  public get activeCountValue(): number {
    return this.activeCount;
  }

  public get maxActiveCountValue(): number {
    return this.maxActiveCount;
  }

  constructor(options: DeliveryWorkerOptions) {
    this.prisma = options.prisma;
    this.logger = options.logger ?? console;
    this.workerId = options.workerId ?? `worker-${crypto.randomBytes(4).toString('hex')}`;
    this.pollIntervalMs = options.pollIntervalMs ?? 2000;
    this.batchSize = options.batchSize ?? 10;
    this.concurrency = options.concurrency ?? 5;
    this.leaseTimeoutMs = options.leaseTimeoutMs ?? 30000;
    this.httpTimeoutMs = options.httpTimeoutMs ?? 10000;
    this.baseRetryDelayMs = options.baseRetryDelayMs ?? 1000;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 10000;
    this.urlSecurity = options.urlSecurity;
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.logger.info(
      { workerId: this.workerId, pollIntervalMs: this.pollIntervalMs },
      'RelayBox delivery worker started',
    );
    void this.recordHeartbeat('ACTIVE', true);
    this.scheduleNextTick(0);
  }

  public async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.inFlightPromise) {
      await this.inFlightPromise;
    }
    this.activeCount = 0;
    await this.recordHeartbeat('STOPPED', true);
    this.logger.info({ workerId: this.workerId }, 'RelayBox delivery worker stopped');
  }

  private async recordHeartbeat(status: 'ACTIVE' | 'STOPPED', force = false): Promise<void> {
    const nowMs = Date.now();
    if (!force && nowMs - this.lastHeartbeatAtMs < this.heartbeatIntervalMs) {
      return;
    }
    this.lastHeartbeatAtMs = nowMs;
    try {
      await this.prisma.workerHeartbeat.upsert({
        where: { id: this.workerId },
        create: {
          id: this.workerId,
          pollIntervalMs: this.pollIntervalMs,
          processedCount: this.processedCount,
          concurrency: this.concurrency,
          activeCount: this.activeCount,
          failedCount: this.failedCount,
          status,
          lastHeartbeatAt: new Date(nowMs),
        },
        update: {
          pollIntervalMs: this.pollIntervalMs,
          processedCount: this.processedCount,
          concurrency: this.concurrency,
          activeCount: this.activeCount,
          failedCount: this.failedCount,
          status,
          lastHeartbeatAt: new Date(nowMs),
        },
      });
    } catch (err) {
      this.logger.warn({ err, workerId: this.workerId }, 'Failed to record worker heartbeat');
    }
  }

  private scheduleNextTick(delayMs: number): void {
    if (!this.running) return;
    this.timer = setTimeout(() => {
      this.inFlightPromise = this.runOnce()
        .catch((err) => {
          this.logger.error({ err, workerId: this.workerId }, 'Worker tick failed');
        })
        .finally(() => {
          this.inFlightPromise = null;
          if (this.running) {
            this.scheduleNextTick(this.pollIntervalMs);
          }
        });
    }, delayMs);
  }

  public async runOnce(): Promise<WorkerTickResult> {
    await this.recordHeartbeat('ACTIVE');
    const recovered = await recoverStaleDeliveries(this.prisma, this.leaseTimeoutMs);
    if (recovered > 0) {
      this.logger.warn(
        { workerId: this.workerId, recovered },
        'Recovered stale PROCESSING deliveries',
      );
    }

    const claimed = await claimPendingDeliveries(
      this.prisma,
      this.workerId,
      this.batchSize,
      this.leaseTimeoutMs,
    );

    const summary: WorkerTickResult = {
      recovered,
      claimed: claimed.length,
      succeeded: 0,
      retried: 0,
      failed: 0,
      rateLimitDelayed: 0,
      circuitDelayed: 0,
    };

    if (claimed.length === 0) {
      return summary;
    }

    // Process claimed deliveries with bounded concurrency
    const queue = [...claimed];
    const workerCount = Math.min(this.concurrency, queue.length);

    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (queue.length > 0) {
          const item = queue.shift();
          if (!item) break;
          this.activeCount += 1;
          this.maxActiveCount = Math.max(this.maxActiveCount, this.activeCount);
          await this.recordHeartbeat('ACTIVE');
          let outcome: 'succeeded' | 'retried' | 'failed' | 'rate_limited' | 'circuit_delayed';
          try {
            outcome = await this.processDelivery(item);
          } finally {
            this.activeCount = Math.max(0, this.activeCount - 1);
          }
          if (outcome === 'rate_limited') {
            summary.rateLimitDelayed += 1;
          } else if (outcome === 'circuit_delayed') {
            summary.circuitDelayed += 1;
          } else {
            this.processedCount += 1;
            if (outcome === 'succeeded') summary.succeeded += 1;
            else if (outcome === 'retried') summary.retried += 1;
            else {
              summary.failed += 1;
              this.failedCount += 1;
            }
          }
        }
      }),
    );

    return summary;
  }

  private async processDelivery(
    delivery: ClaimedDelivery,
  ): Promise<'succeeded' | 'retried' | 'failed' | 'rate_limited' | 'circuit_delayed'> {
    const attemptNumber = delivery.attemptCount + 1;

    if (!delivery.destination.isActive || delivery.destination.deletedAt !== null) {
      const now = new Date();
      assertValidStatusTransition(delivery.status, DeliveryStatus.FAILED);
      await this.prisma.$transaction([
        this.prisma.deliveryAttempt.create({
          data: {
            deliveryId: delivery.id,
            attemptNumber,
            startedAt: now,
            completedAt: now,
            httpStatus: null,
            responseSnippet: null,
            errorCode: 'DESTINATION_INACTIVE',
            errorMessage: 'Destination is inactive or deleted',
            durationMs: 0,
          },
        }),
        this.prisma.delivery.update({
          where: { id: delivery.id },
          data: {
            status: DeliveryStatus.FAILED,
            attemptCount: attemptNumber,
            lockedAt: null,
            lockedBy: null,
            lastHttpStatus: null,
            lastErrorCode: 'DESTINATION_INACTIVE',
            lastErrorMessage: 'Destination is inactive or deleted',
            completedAt: now,
          },
        }),
      ]);

      this.logger.info(
        {
          deliveryId: delivery.id,
          eventId: delivery.eventId,
          destinationId: delivery.destinationId,
          attemptNumber,
          outcome: 'failed',
          errorCode: 'DESTINATION_INACTIVE',
        },
        'Delivery failed because destination is inactive or deleted',
      );
      return 'failed';
    }

    const circuitReservation = await reserveCircuitBreakerSlot(
      this.prisma,
      delivery.destinationId,
      this.leaseTimeoutMs,
    );
    if (!circuitReservation.allowed) {
      const retryAt = circuitReservation.retryAt ?? new Date(Date.now() + 5000);
      await this.prisma.delivery.update({
        where: { id: delivery.id },
        data: {
          status: DeliveryStatus.PENDING,
          nextAttemptAt: retryAt,
          lockedAt: null,
          lockedBy: null,
        },
      });
      this.logger.info(
        {
          deliveryId: delivery.id,
          eventId: delivery.eventId,
          destinationId: delivery.destinationId,
          circuitState: circuitReservation.circuitState,
          nextAttemptAt: retryAt.toISOString(),
          outcome: 'circuit_delayed',
        },
        'Delivery postponed because destination circuit is open or probe slots are full',
      );
      return 'circuit_delayed';
    }

    const reservation = await reserveDestinationRateLimit(
      this.prisma,
      delivery.destinationId,
    );
    if (!reservation.allowed && reservation.retryAt) {
      if (circuitReservation.isProbe) {
        await releaseCircuitBreakerProbeSlot(this.prisma, delivery.destinationId);
      }
      await this.prisma.delivery.update({
        where: { id: delivery.id },
        data: {
          status: DeliveryStatus.PENDING,
          nextAttemptAt: reservation.retryAt,
          lockedAt: null,
          lockedBy: null,
          delayedByRateLimit: true,
          rateLimitDelayCount: { increment: 1 },
        },
      });
      this.logger.info(
        {
          deliveryId: delivery.id,
          eventId: delivery.eventId,
          destinationId: delivery.destinationId,
          nextAttemptAt: reservation.retryAt.toISOString(),
          outcome: 'rate_limited',
        },
        'Delivery delayed by destination rate limit',
      );
      return 'rate_limited';
    }

    const result = await sendWebhookHttpRequest({
      deliveryId: delivery.id,
      attemptNumber,
      eventId: delivery.eventId,
      eventType: delivery.event.type,
      eventPayload: delivery.event.payload,
      destinationUrl: delivery.destination.url,
      destinationSecret: delivery.destination.secret,
      timeoutMs: this.httpTimeoutMs,
      urlSecurity: this.urlSecurity,
    });

    if (result.ok) {
      assertValidStatusTransition(delivery.status, DeliveryStatus.SUCCEEDED);
      await this.prisma.$transaction([
        this.prisma.deliveryAttempt.create({
          data: {
            deliveryId: delivery.id,
            attemptNumber,
            startedAt: result.startedAt,
            completedAt: result.completedAt,
            httpStatus: result.httpStatus,
            responseSnippet: result.responseSnippet,
            errorCode: null,
            errorMessage: null,
            durationMs: result.durationMs,
          },
        }),
        this.prisma.delivery.update({
          where: { id: delivery.id },
          data: {
            status: DeliveryStatus.SUCCEEDED,
            attemptCount: attemptNumber,
            lockedAt: null,
            lockedBy: null,
            lastHttpStatus: result.httpStatus,
            lastErrorCode: null,
            lastErrorMessage: null,
            completedAt: result.completedAt,
          },
        }),
      ]);

      await recordCircuitBreakerSuccess(
        this.prisma,
        delivery.destinationId,
        circuitReservation.isProbe,
      );

      this.logger.info(
        {
          deliveryId: delivery.id,
          eventId: delivery.eventId,
          destinationId: delivery.destinationId,
          attemptNumber,
          httpStatus: result.httpStatus,
          durationMs: result.durationMs,
          outcome: 'succeeded',
        },
        'Webhook delivery succeeded',
      );
      return 'succeeded';
    }

    const errorCode = result.errorCode ?? 'UNEXPECTED_ERROR';
    await recordCircuitBreakerFailure(
      this.prisma,
      delivery.destinationId,
      errorCode,
      circuitReservation.isProbe,
    );
    const canRetry =
      isRetryableOutcome(errorCode) && attemptNumber < delivery.maxAttempts;

    if (canRetry) {
      const delayMs = computeBackoffDelayMs(attemptNumber, this.baseRetryDelayMs);
      const nextAttemptAt = new Date(result.completedAt.getTime() + delayMs);
      assertValidStatusTransition(delivery.status, DeliveryStatus.PENDING);

      await this.prisma.$transaction([
        this.prisma.deliveryAttempt.create({
          data: {
            deliveryId: delivery.id,
            attemptNumber,
            startedAt: result.startedAt,
            completedAt: result.completedAt,
            httpStatus: result.httpStatus,
            responseSnippet: result.responseSnippet,
            errorCode,
            errorMessage: result.errorMessage,
            durationMs: result.durationMs,
          },
        }),
        this.prisma.delivery.update({
          where: { id: delivery.id },
          data: {
            status: DeliveryStatus.PENDING,
            attemptCount: attemptNumber,
            nextAttemptAt,
            lockedAt: null,
            lockedBy: null,
            lastHttpStatus: result.httpStatus,
            lastErrorCode: errorCode,
            lastErrorMessage: result.errorMessage,
          },
        }),
      ]);

      this.logger.warn(
        {
          deliveryId: delivery.id,
          eventId: delivery.eventId,
          destinationId: delivery.destinationId,
          attemptNumber,
          httpStatus: result.httpStatus,
          errorCode,
          durationMs: result.durationMs,
          nextAttemptAt: nextAttemptAt.toISOString(),
          outcome: 'retried',
        },
        'Webhook delivery failed; scheduled retry',
      );
      return 'retried';
    }

    assertValidStatusTransition(delivery.status, DeliveryStatus.FAILED);
    await this.prisma.$transaction([
      this.prisma.deliveryAttempt.create({
        data: {
          deliveryId: delivery.id,
          attemptNumber,
          startedAt: result.startedAt,
          completedAt: result.completedAt,
          httpStatus: result.httpStatus,
          responseSnippet: result.responseSnippet,
          errorCode,
          errorMessage: result.errorMessage,
          durationMs: result.durationMs,
        },
      }),
      this.prisma.delivery.update({
        where: { id: delivery.id },
        data: {
          status: DeliveryStatus.FAILED,
          attemptCount: attemptNumber,
          lockedAt: null,
          lockedBy: null,
          lastHttpStatus: result.httpStatus,
          lastErrorCode: errorCode,
          lastErrorMessage: result.errorMessage,
          completedAt: result.completedAt,
        },
      }),
    ]);

    this.logger.error(
      {
        deliveryId: delivery.id,
        eventId: delivery.eventId,
        destinationId: delivery.destinationId,
        attemptNumber,
        httpStatus: result.httpStatus,
        errorCode,
        durationMs: result.durationMs,
        outcome: 'failed',
      },
      'Webhook delivery permanently failed',
    );
    return 'failed';
  }
}
