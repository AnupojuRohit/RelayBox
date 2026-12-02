export interface RelayBoxOptions { apiKey: string; baseUrl?: string; timeoutMs?: number }
export interface EventRecord { id: string; type: string; payload: Record<string, unknown>; idempotencyKey: string | null; createdAt: string }
export interface IngestResponse { event: EventRecord; deliveriesCreated: number; deliveries: Array<{ id: string; destinationId: string; status: string }>; deduplicated: boolean }
export interface Page<T> { items: T[]; total: number; limit: number; offset: number }
export interface DestinationRecord { id: string; name: string; url: string; isActive: boolean; rateLimitRequestsPerMinute: number | null; createdAt: string; updatedAt: string }
export interface DeliveryRecord { id: string; eventId: string; destinationId: string; status: 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED'; attemptCount: number; maxAttempts: number; nextAttemptAt: string; attempts: Array<{ attemptNumber: number; httpStatus: number | null; errorCode: string | null; errorMessage: string | null; durationMs: number }> }
export class RelayBoxError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); this.name = 'RelayBoxError'; }
}
export class RelayBox {
  private readonly baseUrl: string;
  constructor(private readonly options: RelayBoxOptions) {
    if (!options.apiKey) throw new Error('RelayBox apiKey is required');
    this.baseUrl = (options.baseUrl ?? 'http://localhost:3000').replace(/\/$/, '');
  }
  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 10_000);
    try {
      const response = await fetch(`${this.baseUrl}${path}`, { ...init, signal: controller.signal, headers: { Authorization: `Bearer ${this.options.apiKey}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers } });
      const body = await response.json() as T | { error?: { code?: string; message?: string } };
      if (!response.ok) { const err = body as { error?: { code?: string; message?: string } }; throw new RelayBoxError(response.status, err.error?.code ?? `HTTP_${response.status}`, err.error?.message ?? 'RelayBox request failed'); }
      return body as T;
    } catch (error) {
      if (error instanceof RelayBoxError) throw error;
      if (error instanceof Error && error.name === 'AbortError') throw new RelayBoxError(408, 'REQUEST_TIMEOUT', 'RelayBox request timed out; increase timeoutMs or retry safely with the same idempotency key');
      throw new RelayBoxError(0, 'NETWORK_ERROR', `Unable to reach RelayBox: ${error instanceof Error ? error.message : 'network error'}`);
    } finally { clearTimeout(timer); }
  }
  events = {
    create: (input: { type: string; payload: Record<string, unknown> }, options: { idempotencyKey?: string } = {}) => this.request<IngestResponse>('/events', { method: 'POST', body: JSON.stringify(input), ...(options.idempotencyKey ? { headers: { 'Idempotency-Key': options.idempotencyKey } } : {}) }),
    get: (id: string) => this.request<EventRecord & { deliveries: unknown[] }>(`/events/${encodeURIComponent(id)}`),
    list: (query = '') => this.request<Page<unknown>>(`/events${query ? `?${query.replace(/^\?/, '')}` : ''}`),
  };
  destinations = { list: () => this.request<Page<DestinationRecord>>('/destinations') };
  deliveries = { get: (id: string) => this.request<DeliveryRecord>(`/deliveries/${encodeURIComponent(id)}`) };
}
