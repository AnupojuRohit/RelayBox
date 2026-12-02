# RelayBox Architecture & Engineering Decisions

## System and delivery sequence

```mermaid
flowchart LR
  App[Calling application] -->|Scoped bearer key| API[Fastify API]
  Web[Next.js dashboard] -->|CORS and bearer key| API
  API --> Auth[API key and scope check]
  Auth --> Domain[Domain routes and services]
  Domain -->|Event and deliveries transaction| DB[(PostgreSQL)]
  Worker[Separate delivery worker] -->|Poll and claim due work| DB
  Worker -->|Validate, sign, send HTTP POST| Target[Destination endpoint]
  Target -->|HTTP response| Worker
  Worker -->|Delivery and attempt result| DB
  Receiver[Local receiver] -. local demo target .-> Worker
```

```mermaid
sequenceDiagram
  participant Client as Application
  participant API as API
  participant DB as PostgreSQL
  participant Worker
  participant Target as Destination
  Client->>API: POST /events with idempotency key
  API->>DB: Transaction: event and PENDING deliveries
  DB-->>API: Commit
  API-->>Client: 202 Accepted
  loop Worker polling
    Worker->>DB: Recover stale leases and claim due rows
    DB-->>Worker: Claimed rows
    Worker->>Target: Signed webhook HTTP POST
    Target-->>Worker: HTTP response or transport failure
    Worker->>DB: Save attempt and update delivery state
  end
```

The API acknowledges durable persistence, while the worker owns network delivery. A crash after a remote endpoint accepts a request but before the result transaction commits can cause a repeated send after lease recovery; delivery is at-least-once, not exactly-once.

## 1. Modular Monolith & Process Separation

RelayBox is structured as a single TypeScript codebase (`apps/api`) with two independent runtime entrypoints:
- **API Server** (`src/server.ts`): Handles HTTP validation, destination management, transactional event ingestion, and delivery inspection.
- **Delivery Worker** (`src/worker.ts`): Polls PostgreSQL for due deliveries, claims work safely, executes HTTP POST requests, records attempt history, and schedules retries.

Running them as separate processes against a shared PostgreSQL database ensures that event ingestion stays fast and decoupled from slow or failing consumer endpoints, without introducing Redis, Kafka, or RabbitMQ.

## 2. Event Lifecycle (Ingestion to Completion)

1. **Ingestion (`POST /events`)**:
   - Validates `type`, `payload`, and optional `Idempotency-Key`.
   - Inside a single `prisma.$transaction`, inserts the `Event`, queries active non-deleted `Destination` rows, and bulk-inserts `Delivery` rows in `PENDING` status.
   - Returns `202 Accepted` immediately; acceptance is explicitly separated from delivery.
2. **Claiming (`DeliveryWorker`)**:
   - Periodically runs `recoverStaleDeliveries` followed by `claimPendingDeliveries`.
   - `claimPendingDeliveries` uses an atomic `WITH claimed AS (SELECT id FROM deliveries WHERE status = 'PENDING' AND next_attempt_at <= NOW() ORDER BY next_attempt_at ASC LIMIT $1 FOR UPDATE SKIP LOCKED) UPDATE deliveries ... SET status = 'PROCESSING', locked_at = NOW(), locked_by = $2`.
   - Why `FOR UPDATE SKIP LOCKED`? Multiple workers can poll concurrently without blocking on each other's locked rows and without ever claiming the same delivery twice.
3. **HTTP Delivery & Signing**:
   - Resolves and validates the destination URL immediately before connecting.
   - Signs `${timestamp}.${rawBody}` with HMAC-SHA256 using the destination's secret.
   - Sends HTTP `POST` with a strict request timeout (`DELIVERY_HTTP_TIMEOUT_MS`) and captures up to 1024 bytes of the response body.
4. **Attempt Recording & State Transition**:
   - Atomically inserts a `DeliveryAttempt` row and updates `Delivery` in a single transaction:
     - **2xx**: `PROCESSING -> SUCCEEDED`, sets `completedAt`.
     - **Retryable failure** (`5xx`, `408`, `429`, `TIMEOUT`, `CONNECTION_ERROR`, `DNS_ERROR`) with `attemptCount < maxAttempts`: `PROCESSING -> PENDING`, sets `nextAttemptAt = now + baseDelayMs * 2^(attempt - 1)`.
     - **Permanent failure** (`4xx` other than `408`/`429`, `3xx`, `SSRF_BLOCKED`, `DESTINATION_INACTIVE`, or `attemptCount >= maxAttempts`): `PROCESSING -> FAILED`, sets `completedAt`.

## 3. Stale `PROCESSING` Recovery (Lease Timeout)

If a worker crashes or is killed mid-delivery, rows it claimed remain in `PROCESSING` with `locked_at` set. Before each claim batch, `recoverStaleDeliveries` atomically transitions any `PROCESSING` row whose `locked_at < NOW() - WORKER_LEASE_TIMEOUT_MS` back to `PENDING` (or `FAILED` if `attemptCount >= maxAttempts`), clearing `locked_at` and `locked_by` so work is never permanently stuck.

## 4. Idempotency

`events.idempotency_key` has a PostgreSQL `UNIQUE` constraint. When `POST /events` includes `Idempotency-Key`, RelayBox checks for an existing event and also catches `P2002` unique constraint violations to handle concurrent duplicate requests safely, returning `200 OK` with `deduplicated: true` without creating duplicate events or deliveries.

## 5. SSRF Protection & Known MVP Limitations

Before both destination registration (syntax check) and HTTP delivery (DNS resolution + IP check):
- Rejects non-`http:`/`https:` schemes, embedded credentials, and blocked hostnames (`localhost`, `*.localhost`, `*.local`, `metadata.google.internal`).
- Resolves DNS via `dns.lookup(hostname, { all: true })` and rejects if any returned address falls into loopback, RFC 1918 private, CGNAT (`100.64.0.0/10`), link-local (`169.254.0.0/16` including cloud metadata), multicast, or IPv6 ULA/link-local/loopback/IPv4-mapped ranges.
- Pins the TCP socket to the validated IP using a custom `lookup` function on `http.request` / `https.request`, mitigating DNS rebinding TOCTOU races while preserving `Host` and TLS SNI.
- Does not follow HTTP 3xx redirects automatically.

**Engineering Controls:**
- Destinations may set `rateLimitRequestsPerMinute`; coordination is persisted on the destination row and reserved atomically through PostgreSQL row locking. Rate-limited deliveries remain PENDING and are not counted as HTTP attempts.
- Workers enforce `WORKER_CONCURRENCY`; heartbeats expose configured and active in-flight capacity.
- Destination claim buckets are interleaved to reduce noisy-destination monopolization.

**MVP Limitations:**
- Polling-based worker (`WORKER_POLL_INTERVAL_MS`, default 2s) rather than `LISTEN/NOTIFY` push wakeup.

## 6. Phase 3 & 4 Extensions

- **Manual Retry vs. Event Replay**: Manual retry (`POST /deliveries/:id/retry`) transitions an existing `FAILED` delivery back to `PENDING` via an atomic conditional `UPDATE`, preserving its `DeliveryAttempt` history. Event replay (`POST /events/:id/replay`) creates new `isReplay: true` `Delivery` rows for selected active destinations, leaving original deliveries untouched. Consumers should remain idempotent using `X-RelayBox-Event-Id` or `X-RelayBox-Delivery-Id`.
- **Worker Heartbeat**: Workers upsert `worker_heartbeats` at `WORKER_HEARTBEAT_INTERVAL_MS` (default 10s) and mark `STOPPED` on graceful shutdown; `/health/system` treats heartbeats older than 30s as stale.
- **Local Receiver (`apps/receiver`)**: Standalone Fastify consumer persisting requests and simulation config in `apps/receiver/data/*.json` (single-process local-dev limitation).
- **Dashboard (`apps/web`)**: Next.js App Router UI on port `3001` communicating with `apps/api` (`3000`) via CORS-configured JSON endpoints.

## 7. Phase 7 — Destination Circuit Breakers

- **Failure Isolation**: Each destination tracks `CLOSED`, `OPEN`, and `HALF_OPEN` state in PostgreSQL (`destinations` table). Remote transport/5xx/408 failures increment `circuit_consecutive_failures` until `circuit_failure_threshold` opens the circuit for `circuit_open_duration_ms`.
- **Pre-claim Skipping & Probe Reservation**: `claimPendingDeliveries` skips `OPEN` destinations until `circuit_open_until <= NOW()`, avoiding wasted worker capacity and fake `DeliveryAttempt` rows. `reserveCircuitBreakerSlot` uses `FOR UPDATE` row locking to cap concurrent `HALF_OPEN` probes and recover expired probe reservations after `leaseTimeoutMs`. See [CIRCUIT_BREAKER.md](CIRCUIT_BREAKER.md).

## 8. Phase 8 — Credentials and developer integration

`ApiKey` rows store a public prefix, a peppered HMAC-SHA256 hash, scopes, created/last-used/revoked timestamps. The raw random key is returned only on create. Fastify route prehandlers validate the bearer token with `timingSafeEqual`, atomically update last-used time only while the key remains active, then enforce the route scope. `GET /health` and `GET /health/db` are public; system health, metrics, events, destinations, deliveries and key management require scopes. See [SECURITY.md](SECURITY.md).

```mermaid
flowchart LR
  Client[Developer app] -->|Bearer API key| Auth[Fastify scope prehandler]
  Auth -->|prefix lookup + HMAC compare| PG[(PostgreSQL ApiKey)]
  Auth -->|authorized scope| Route[Module route]
  Route --> Domain[Prisma domain service]
```

Key management has one explicit first-key bootstrap for trusted non-production use. Production requires `API_KEY_PEPPER` and does not register bootstrap. The dashboard stores its operator key only in module memory; refreshing clears it. Interactive OpenAPI UI and YAML are served locally by Fastify, using `swagger-ui-dist` assets.
