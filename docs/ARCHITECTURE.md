# RelayBox Architecture & Engineering Decisions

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

**MVP Limitations:**
- No per-destination rate limiting or circuit breaker yet.
- Polling-based worker (`WORKER_POLL_INTERVAL_MS`, default 2s) rather than `LISTEN/NOTIFY` push wakeup.
- No dead-letter replay endpoint yet (planned for Phase 3).
