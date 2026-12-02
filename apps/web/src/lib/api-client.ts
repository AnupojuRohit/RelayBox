import type {
  ApiErrorPayload,
  CreatedDestination,
  DashboardMetrics,
  DeliveryDetail,
  DeliveryListItem,
  DeliveryStatus,
  Destination,
  DestinationDetail,
  DestinationTestResult,
  EventDetail,
  EventListItem,
  IngestEventResponse,
  MetricsWindow,
  PaginatedResponse,
  ReplayEventResponse,
  SystemHealth,
} from '@/types/api';

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') || 'http://localhost:3000';

export const RECEIVER_URL =
  process.env.NEXT_PUBLIC_RECEIVER_URL?.replace(/\/$/, '') || 'http://localhost:4000';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: Array<{ path?: string; message: string }>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Array<{ path?: string; message: string }>,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function requestJson<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = 15_000,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        ...(apiKeyInMemory ? { Authorization: `Bearer ${apiKeyInMemory}` } : {}),
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
      cache: 'no-store',
    });

    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }

    if (!res.ok) {
      const errPayload = parsed as ApiErrorPayload | null;
      const code = errPayload?.error?.code ?? `HTTP_${res.status}`;
      const message =
        errPayload?.error?.message ?? `API request failed with HTTP ${res.status}`;
      throw new ApiClientError(res.status, code, message, errPayload?.error?.details);
    }

    return parsed as T;
  } catch (err) {
    if (err instanceof ApiClientError) {
      throw err;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ApiClientError(408, 'REQUEST_TIMEOUT', 'Request to RelayBox API timed out');
    }
    throw new ApiClientError(
      0,
      'API_UNAVAILABLE',
      'Unable to reach RelayBox API. Ensure the API server is running.',
    );
  } finally {
    clearTimeout(timer);
  }
}

function toQueryString(params: Record<string, string | number | boolean | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      sp.set(k, String(v));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

export const apiClient = {
  createApiKey(input: { name: string; scopes: string[] }, bootstrap = false) {
    return requestJson<{ id: string; name: string; prefix: string; scopes: string[]; createdAt: string; secret: string }>(bootstrap ? '/api-keys/bootstrap' : '/api-keys', { method: 'POST', body: JSON.stringify(input) });
  },
  listApiKeys() {
    return requestJson<{ items: Array<{ id: string; name: string; prefix: string; scopes: string[]; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }> }>('/api-keys');
  },
  revokeApiKey(id: string) {
    return requestJson<{ id: string; revoked: true }>(`/api-keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
  getMetrics(window: MetricsWindow = '24h') {
    return requestJson<DashboardMetrics>(`/metrics${toQueryString({ window })}`);
  },

  getSystemHealth() {
    return requestJson<SystemHealth>('/health/system');
  },

  listDestinations(params: { isActive?: boolean; search?: string; limit?: number; offset?: number } = {}) {
    return requestJson<PaginatedResponse<Destination>>(
      `/destinations${toQueryString(params)}`,
    );
  },

  getDestination(id: string) {
    return requestJson<DestinationDetail>(`/destinations/${encodeURIComponent(id)}`);
  },

  createDestination(input: {
    name: string;
    url: string;
    isActive?: boolean;
    rateLimitRequestsPerMinute?: number | null;
  }) {
    return requestJson<CreatedDestination>('/destinations', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  updateDestination(
    id: string,
    input: {
      name?: string;
      url?: string;
      isActive?: boolean;
      rateLimitRequestsPerMinute?: number | null;
      circuitFailureThreshold?: number;
      circuitOpenDurationMs?: number;
      circuitHalfOpenMaxProbes?: number;
      circuitSuccessThreshold?: number;
    },
  ) {
    return requestJson<Destination>(`/destinations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  resetDestinationCircuit(id: string) {
    return requestJson<Destination>(
      `/destinations/${encodeURIComponent(id)}/circuit/reset`,
      { method: 'POST', body: JSON.stringify({}) },
    );
  },

  deleteDestination(id: string) {
    return requestJson<{ id: string; deleted: true; deletedAt: string }>(
      `/destinations/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    );
  },

  testDestination(id: string) {
    return requestJson<DestinationTestResult>(
      `/destinations/${encodeURIComponent(id)}/test`,
      { method: 'POST', body: JSON.stringify({}) },
    );
  },

  listEvents(
    params: {
      type?: string;
      eventId?: string;
      status?: DeliveryStatus;
      limit?: number;
      offset?: number;
    } = {},
  ) {
    return requestJson<PaginatedResponse<EventListItem>>(
      `/events${toQueryString(params)}`,
    );
  },

  getEvent(id: string) {
    return requestJson<EventDetail>(`/events/${encodeURIComponent(id)}`);
  },

  ingestEvent(
    input: { type: string; payload: Record<string, unknown>; idempotencyKey?: string },
  ) {
    return requestJson<IngestEventResponse>('/events', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  replayEvent(id: string, destinationIds?: string[]) {
    return requestJson<ReplayEventResponse>(
      `/events/${encodeURIComponent(id)}/replay`,
      {
        method: 'POST',
        body: JSON.stringify(destinationIds ? { destinationIds } : {}),
      },
    );
  },

  listDeliveries(
    params: {
      status?: DeliveryStatus;
      eventId?: string;
      destinationId?: string;
      eventType?: string;
      errorCode?: string;
      retryable?: boolean;
      limit?: number;
      offset?: number;
    } = {},
  ) {
    return requestJson<PaginatedResponse<DeliveryListItem>>(
      `/deliveries${toQueryString(params)}`,
    );
  },

  getDelivery(id: string) {
    return requestJson<DeliveryDetail>(`/deliveries/${encodeURIComponent(id)}`);
  },

  retryDelivery(id: string) {
    return requestJson<DeliveryListItem>(
      `/deliveries/${encodeURIComponent(id)}/retry`,
      { method: 'POST', body: JSON.stringify({}) },
    );
  },
};

let apiKeyInMemory: string | null = null;
export function setApiKeyInMemory(apiKey: string | null): void { apiKeyInMemory = apiKey; }
export function getApiKeyInMemory(): string | null { return apiKeyInMemory; }
