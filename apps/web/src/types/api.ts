export type DeliveryStatus = 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED';
export type MetricsWindow = '1h' | '24h' | '7d';
export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';
export type DestinationHealthStatus =
  | 'HEALTHY'
  | 'DEGRADED'
  | 'OPEN_CIRCUIT'
  | 'RECOVERING'
  | 'UNKNOWN';

export interface DestinationCircuitInfo {
  state: CircuitState;
  failureThreshold: number;
  openDurationMs: number;
  halfOpenMaxProbes: number;
  successThreshold: number;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  openedAt: string | null;
  openUntil: string | null;
  lastFailureAt: string | null;
  lastSuccessAt: string | null;
}

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details?: Array<{ path?: string; message: string }>;
  };
}

export interface Destination {
  id: string;
  name: string;
  url: string;
  isActive: boolean;
  rateLimitRequestsPerMinute: number | null;
  rateLimitActive: boolean;
  health: DestinationHealthStatus;
  circuit: DestinationCircuitInfo;
  createdAt: string;
  updatedAt: string;
}

export interface CreatedDestination extends Destination {
  secret: string;
}

export interface DestinationDetail extends Destination {
  stats: {
    total: number;
    succeeded: number;
    failed: number;
    pending: number;
    processing: number;
  };
  recentDeliveries: Array<{
    id: string;
    eventId: string;
    status: DeliveryStatus;
    attemptCount: number;
    maxAttempts: number;
    lastHttpStatus: number | null;
    lastErrorCode: string | null;
    createdAt: string;
    event: {
      id: string;
      type: string;
      createdAt: string;
    };
  }>;
}

export interface DestinationTestResult {
  destinationId: string;
  persisted: false;
  ok: boolean;
  httpStatus: number | null;
  durationMs: number;
  errorCode: string | null;
  errorMessage: string | null;
  responseSnippet: string | null;
}

export interface EventListItem {
  id: string;
  type: string;
  idempotencyKey: string | null;
  createdAt: string;
  deliverySummary: {
    total: number;
    succeeded: number;
    failed: number;
    pending: number;
    processing: number;
  };
}

export interface EventDetail {
  id: string;
  type: string;
  payload: unknown;
  idempotencyKey: string | null;
  createdAt: string;
  deliveries: Array<{
    id: string;
    destinationId: string;
    status: DeliveryStatus;
    attemptCount: number;
    maxAttempts: number;
    nextAttemptAt: string;
    lastHttpStatus: number | null;
    lastErrorCode: string | null;
    lastErrorMessage: string | null;
    completedAt: string | null;
    createdAt: string;
    updatedAt: string;
    destination: {
      id: string;
      name: string;
      url: string;
      isActive: boolean;
      deletedAt: string | null;
    };
  }>;
}

export interface IngestEventResponse {
  event: {
    id: string;
    type: string;
    payload: unknown;
    idempotencyKey: string | null;
    createdAt: string;
  };
  deliveriesCreated: number;
  deliveries: Array<{
    id: string;
    destinationId: string;
    status: DeliveryStatus;
    attemptCount: number;
    maxAttempts: number;
    nextAttemptAt: string;
    createdAt: string;
  }>;
  deduplicated: boolean;
}

export interface ReplayEventResponse {
  eventId: string;
  deliveriesCreated: number;
  deliveries: Array<{
    id: string;
    destinationId: string;
    status: DeliveryStatus;
    attemptCount: number;
    maxAttempts: number;
    nextAttemptAt: string;
    isReplay: boolean;
    createdAt: string;
  }>;
}

export interface DeliveryListItem {
  id: string;
  eventId: string;
  destinationId: string;
  status: DeliveryStatus;
  attemptCount: number;
  maxAttempts: number;
  nextAttemptAt: string;
  lastHttpStatus: number | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  isReplay: boolean;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  event: {
    id: string;
    type: string;
    createdAt: string;
  };
  destination: {
    id: string;
    name: string;
    url: string;
    isActive: boolean;
    deletedAt: string | null;
  };
}

export interface DeliveryAttemptItem {
  id: string;
  deliveryId: string;
  attemptNumber: number;
  startedAt: string;
  completedAt: string;
  httpStatus: number | null;
  responseSnippet: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  durationMs: number;
}

export interface DeliveryDetail extends DeliveryListItem {
  event: {
    id: string;
    type: string;
    payload: unknown;
    idempotencyKey: string | null;
    createdAt: string;
  };
  attempts: DeliveryAttemptItem[];
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface DashboardMetrics {
  window: MetricsWindow;
  since: string;
  summary: {
    totalEvents: number;
    totalDeliveries: number;
    succeededDeliveries: number;
    failedDeliveries: number;
    pendingDeliveries: number;
    processingDeliveries: number;
    retryableDeliveries: number;
    activeDestinations: number;
    totalAttempts: number;
    successRate: number | null;
    avgLatencyMs: number | null;
  };
  timeSeries: Array<{
    bucket: string;
    succeeded: number;
    failed: number;
    pending: number;
  }>;
  failureBreakdown: Array<{
    errorCode: string;
    count: number;
  }>;
  recentFailures: Array<{
    id: string;
    eventId: string;
    destinationId: string;
    status: DeliveryStatus;
    attemptCount: number;
    maxAttempts: number;
    lastErrorCode: string | null;
    lastErrorMessage: string | null;
    updatedAt: string;
    event: { id: string; type: string; createdAt: string };
    destination: { id: string; name: string; url: string };
  }>;
}

export interface SystemHealth {
  status: 'healthy' | 'degraded';
  api: 'healthy';
  database: 'connected' | 'disconnected';
  worker: {
    status: 'healthy' | 'degraded' | 'unavailable' | 'unknown';
    activeWorkers: number;
    workers: Array<{
      id: string;
      status: string;
      isLive: boolean;
      startedAt: string;
      lastHeartbeatAt: string;
      pollIntervalMs: number;
      processedCount: number;
      concurrency: number;
      activeCount: number;
      failedCount: number;
    }>;
  };
  checkedAt: string;
}
