# RelayBox — Phases 1–6 Engineering Audit

> Historical phase 1–6 source audit. For current runtime evidence, authentication, load measurements and limitations, see [Release Readiness](RELEASE_READINESS.md). Status entries below predate final live PostgreSQL checks and should not be treated as the current release verdict.

**Audit Date:** 2026-12-02  
**Scope:** Phases 1–6 (Modular Monolith API, PostgreSQL 16, Delivery Worker, Local Receiver, Next.js Dashboard, Hardening & Rate Limiting)

---

## 1. Complete Architecture Diagram

```mermaid
flowchart LR
  App["Producer / Developer"] -->|"POST /events, CRUD /destinations"| API["Fastify API (:3000)"]
  Web["Next.js Dashboard (:3001)"] -->|"CORS JSON REST"| API
  API -->|"Prisma 6 / SQL"| PG[("PostgreSQL 16")]
  Worker["Delivery Worker (worker.ts)"] -->|"FOR UPDATE SKIP LOCKED + Heartbeat"| PG
  Worker -->|"HTTP POST + HMAC-SHA256 + IP Pinning"| Receiver["Local Webhook Receiver (:4000) / Consumer"]
  Receiver -->|"JSON File Store (data/*.json)"| Disk[("Local Disk")]
```

---

## 2. System Flowcharts (Actual Implementation Behavior)

### 2.1 Event Ingestion Flowchart
```mermaid
flowchart TD
  A["POST /events"] --> B["Zod parse body + extract Idempotency-Key"]
  B -->|Invalid| C["400 VALIDATION_ERROR"]
  B -->|Valid| D{"Idempotency-Key present?"}
  D -->|Yes| E["Lookup existing Event by idempotencyKey"]
  E -->|Found| F["200 OK { deduplicated: true, deliveriesCreated: 0 }"]
  E -->|Not found| G["Begin prisma.$transaction"]
  D -->|No| G
  G --> H["INSERT Event"]
  H -->|P2002 race on idempotency_key| I["Catch P2002 -> fetch existing Event -> 200 OK"]
  H -->|OK| J["SELECT active non-deleted Destinations"]
  J --> K{"Count > 0?"}
  K -->|Yes| L["createMany PENDING Deliveries"]
  K -->|No| M["0 Deliveries created"]
  L --> N["Commit TX -> 202 Accepted"]
  M --> N
```

### 2.2 Delivery Lifecycle Flowchart
```mermaid
stateDiagram-v2
  [*] --> PENDING: Event ingested or replayed
  PENDING --> PROCESSING: claimPendingDeliveries (FOR UPDATE SKIP LOCKED)
  PROCESSING --> PENDING: Rate limited / Retryable error (attempt < maxAttempts) / Lease expired
  PROCESSING --> SUCCEEDED: HTTP 2xx
  PROCESSING --> FAILED: Non-retryable error / attempt >= maxAttempts / Destination inactive
  FAILED --> PENDING: Manual retry (POST /deliveries/:id/retry)
  SUCCEEDED --> [*]
```

### 2.3 Automatic Retry Flowchart
```mermaid
flowchart TD
  A["HTTP Attempt Completed (!ok)"] --> B["Classify errorCode (HTTP_5XX, HTTP_429, HTTP_408, TIMEOUT, CONNECTION_ERROR, DNS_ERROR, HTTP_4XX, SSRF_BLOCKED)"]
  B --> C{"isRetryableOutcome(errorCode) AND attemptNumber < maxAttempts?"}
  C -->|Yes| D["delayMs = min(baseDelayMs * 2^(attempt-1), 3600000)"]
  D --> E["TX: INSERT DeliveryAttempt + UPDATE Delivery -> PENDING, nextAttemptAt = now + delayMs"]
  C -->|No| F["TX: INSERT DeliveryAttempt + UPDATE Delivery -> FAILED, completedAt = now"]
```

### 2.4 Manual Retry Flowchart
```mermaid
flowchart TD
  A["POST /deliveries/:id/retry"] --> B["Begin prisma.$transaction"]
  B --> C["SELECT Delivery + Destination"]
  C -->|Not found| D["404 NOT_FOUND"]
  C -->|PROCESSING / PENDING / SUCCEEDED| E["409 CONFLICT"]
  C -->|Destination inactive or deleted| F["409 CONFLICT"]
  C -->|FAILED & active| G["UPDATE deliveries SET status=PENDING, maxAttempts=max(maxAttempts, attemptCount+1), nextAttemptAt=NOW() WHERE id=$id AND status='FAILED'"]
  G -->|count == 0| H["409 CONFLICT (concurrent state change)"]
  G -->|count == 1| I["202 Accepted (Attempt history preserved)"]
```

### 2.5 Event Replay Flowchart
```mermaid
flowchart TD
  A["POST /events/:id/replay"] --> B["Begin prisma.$transaction"]
  B --> C["Find Event by id"]
  C -->|Not found| D["404 NOT_FOUND"]
  C -->|Found| E["Find active non-deleted Destinations (filtered by destinationIds if provided)"]
  E -->|destinationIds given & 0 match| F["400 VALIDATION_ERROR"]
  E -->|0 active destinations| G["202 Accepted { deliveriesCreated: 0 }"]
  E -->|>= 1 active| H["Create new PENDING Delivery rows with isReplay=true"]
  H --> I["202 Accepted (Original delivery history untouched)"]
```

### 2.6 Idempotency Flowchart
```mermaid
flowchart TD
  A["Request with Idempotency-Key"] --> B["Fast-path SELECT WHERE idempotency_key = key"]
  B -->|Hit| C["Return 200 OK + deduplicated: true"]
  B -->|Miss| D["TX: INSERT INTO events (idempotency_key UNIQUE)"]
  D -->|Success| E["Create Deliveries -> 202 Accepted"]
  D -->|Concurrent P2002 Unique Violation| F["Catch P2002 -> SELECT existing Event -> 200 OK"]
```

### 2.7 HMAC Verification Flowchart
```mermaid
flowchart TD
  A["Incoming POST /webhook + X-RelayBox-Signature"] --> B{"Signing secret configured?"}
  B -->|No| C["status = unavailable"]
  B -->|Yes| D["Parse t=<unix_sec>, v1=<hex>"]
  D -->|Missing or malformed| E["status = invalid"]
  D -->|Parsed| F{"|now - t| <= 300s?"}
  F -->|No| G["status = invalid (expired)"]
  F -->|Yes| H["Compute HMAC-SHA256(secret, t + '.' + rawBody)"]
  H --> I["crypto.timingSafeEqual(expected, actual)"]
  I -->|Match| J["status = valid"]
  I -->|Mismatch| K["status = invalid"]
```

### 2.8 SSRF Validation Flowchart
```mermaid
flowchart TD
  A["Destination URL"] --> B["Parse URL + check protocol in {http:, https:} + no credentials"]
  B -->|Fail| C["UnsafeDestinationError -> SSRF_BLOCKED"]
  B -->|Pass| D{"allowPrivateNetworks?"}
  D -->|False| E["Block localhost, *.localhost, *.local, metadata.google.internal, private/loopback/CGNAT/link-local IPs"]
  E -->|Blocked| C
  E -->|Pass| F["dns.lookup(hostname, { all: true })"]
  D -->|True| F
  F -->|Error| G["DNS_ERROR"]
  F -->|Records| H{"Any resolved IP private/reserved & !allowPrivateNetworks?"}
  H -->|Yes| C
  H -->|No| I["Pin TCP socket via custom lookup(resolvedAddress, family) on http/https.request"]
```

### 2.9 Rate-Limit Reservation Flowchart
```mermaid
flowchart TD
  A["processDelivery(delivery)"] --> B["reserveDestinationRateLimit(prisma, destinationId)"]
  B --> C["SELECT * FROM destinations WHERE id=$1 FOR UPDATE"]
  C --> D{"rate_limit_requests_per_minute IS NULL?"}
  D -->|Yes| E["allowed = true"]
  D -->|No| F{"Window expired (>= 1 min) or NULL?"}
  F -->|Yes| G["Reset window_started_at = NOW(), requests_in_window = 1 -> allowed = true"]
  F -->|No| H{"requests_in_window < limit?"}
  H -->|Yes| I["Increment requests_in_window -> allowed = true"]
  H -->|No| J["allowed = false, retryAt = window_started_at + 1 minute"]
```

### 2.10 Worker Concurrency Flowchart
```mermaid
flowchart TD
  A["DeliveryWorker.runOnce()"] --> B["claimPendingDeliveries(batchSize)"]
  B --> C["queue = [...claimed]"]
  C --> D["Spawn min(concurrency, queue.length) async worker coroutines"]
  D --> E["Pop item -> activeCount += 1 -> processDelivery(item) -> activeCount -= 1 (finally)"]
  E -->|Queue non-empty| E
  E -->|Queue empty| F["All coroutines resolve -> return summary"]
```

### 2.11 Backpressure Flowchart
```mermaid
flowchart TD
  A["Rate Limit Exceeded (allowed = false)"] --> B["UPDATE Delivery: status=PENDING, nextAttemptAt=retryAt, delayedByRateLimit=true, rateLimitDelayCount+=1, lockedAt=NULL"]
  B --> C["Delivery leaves active worker slot immediately"]
  C --> D["Worker only claims deliveries where next_attempt_at <= NOW()"]
```

### 2.12 Fair Scheduling Flowchart
```mermaid
flowchart TD
  A["Before Remediation: SELECT ... ORDER BY next_attempt_at ASC LIMIT batchSize"] --> B["Starvation risk: noisy destination fills entire batchSize"]
  C["After Remediation: ROW_NUMBER() OVER (PARTITION BY destination_id ORDER BY next_attempt_at ASC) + FOR UPDATE OF d SKIP LOCKED"] --> D["Interleaved round-robin across destinations at SQL claim time"]
```

### 2.13 Lease Recovery Flowchart
```mermaid
flowchart TD
  A["Start of worker.runOnce()"] --> B["recoverStaleDeliveries(leaseTimeoutMs)"]
  B --> C["UPDATE deliveries WHERE status='PROCESSING' AND locked_at < NOW() - leaseTimeoutMs"]
  C --> D{"attempt_count >= max_attempts?"}
  D -->|Yes| E["status=FAILED, completed_at=NOW(), locked_at=NULL, last_error_code=WORKER_LEASE_EXPIRED"]
  D -->|No| F["status=PENDING, next_attempt_at=NOW(), locked_at=NULL, last_error_code=WORKER_LEASE_EXPIRED"]
```

### 2.14 Frontend Integration Flowchart
```mermaid
flowchart TD
  A["Next.js Page (App Router :3001)"] --> B["apiClient (src/lib/api-client.ts, 15s AbortController timeout)"]
  B -->|"fetch JSON (cache: no-store)"| C["Fastify API (:3000) with CORS"]
  C -->|OK| D["Render real PostgreSQL state + charts"]
  C -->|Error / Timeout| E["ApiClientError -> ErrorBanner (no stack traces)"]
```

### 2.15 Complete Demonstration Flowchart
```mermaid
flowchart LR
  S1["1. Register Receiver (:4000/webhook)"] --> S2["2. Copy whsec_ secret to Receiver"]
  S2 --> S3["3. Send Test Event -> 202 Accepted"]
  S3 --> S4["4. Worker claims & signs -> Receiver 200 OK (Signature Valid)"]
  S4 --> S5["5. Set Receiver 500 -> Send Event -> Retry scheduled"]
  S5 --> S6["6. Set Receiver 200 -> Retry succeeds"]
  S6 --> S7["7. Set Receiver 400 -> FAILED -> Manual Retry / Event Replay"]
```

---

## 3. Phase-by-Phase Requirements Matrix (Initial Audit)

| Phase | Requirement | Expected Behavior | Actual Behavior | Evidence | Defect | Remediation | Status |
|---|---|---|---|---|---|---|---|
| 1 | Destination CRUD & soft delete | Create/read/update/soft-delete without losing deliveries | Implemented in `destinations.service.ts` | `test/destinations.test.ts` (4/4) | None | — | PASS |
| 1 | Event validation & TX ingestion | Zod validation + atomic Event + Delivery creation | Implemented in `events.service.ts` | `test/events.test.ts` (4/4) | None | — | PASS |
| 1 | Idempotency | DB unique key + concurrent race handling | Implemented with `idempotencyKey @unique` + `P2002` catch | `test/events.test.ts` | None | — | PASS |
| 1 | Pagination & filtering | Bounded `limit/offset` + query filters | Implemented across destinations, events, deliveries | Route schemas + `phase3-4.test.ts` | None | — | PASS |
| 2 | Atomic job claiming & multi-worker | `FOR UPDATE SKIP LOCKED` prevents duplicate claims | Implemented in `delivery-claimer.ts` | `test/delivery-engine.test.ts` | None | — | PASS |
| 2 | HTTP delivery, retry & backoff | Real HTTP POST, timeout, 5xx retry, 4xx permanent fail | Implemented in `http-sender.ts`, `retry-policy.ts`, `delivery-worker.ts` | `test/delivery-engine.test.ts` | None | — | PASS |
| 2 | HMAC-SHA256 & SSRF | Signed raw body + DNS IP pinning | Implemented in `crypto.ts` & `url-security.ts` | `test/security-and-crypto.test.ts` | None | — | PASS |
| 2 | Lease recovery | Expired `PROCESSING` rows recovered | Implemented in `recoverStaleDeliveries` | `test/delivery-engine.test.ts` | None | — | PASS |
| 3 | Dashboard, Explorers & Test Event | Real API data, loading/error/empty states | Implemented in `apps/web/src/app/**` | `web:build` passed; live browser check pending | None | Verify live runtime | PARTIAL |
| 3 | Local Webhook Receiver | Persist requests, verify HMAC, simulate 200/400/429/500/503/delay/timeout | Implemented in `apps/receiver/src/**` | `receiver:test` (6/6 tests passed) | Fixed: added `apps/receiver/test/receiver.test.ts` | Added deterministic receiver suite | PASS |
| 4 | Manual retry & Event replay | Preserve attempt/delivery history, atomic state checks | Implemented in `deliveries.service.ts` & `events.service.ts` | `test/phase3-4.test.ts` (previous session); DB offline now | None | — | PASS |
| 4 | Worker heartbeat, metrics & health | Persisted heartbeats, DB-aggregated metrics | Implemented in `delivery-worker.ts` & `metrics.service.ts` | `test/phase3-4.test.ts` (previous session); DB offline now | None | — | PASS |
| 5 | Typed config, DB readiness, logging, CI | `parseEnv`, `waitForDatabase`, correlation IDs, `.github/workflows/ci.yml` | Implemented in `env.ts`, `db.ts`, `app.ts`, `ci.yml` | `test/config.test.ts` + code inspection | None | — | PASS |
| 6 | Per-destination rate limits & reservations | Atomic `FOR UPDATE` window reservation in PostgreSQL | Implemented in `reserveDestinationRateLimit` | Code inspection + `integration-boundary.test.ts` written (DB offline to execute) | None | Run `integration-boundary.test.ts` when DB is up | PARTIAL |
| 6 | Bounded worker concurrency & backpressure | `min(concurrency, queue.length)` + `nextAttemptAt = retryAt` | Implemented in `delivery-worker.ts` | Code inspection; fixed `processedCount` incrementing on `rate_limited` | `processedCount` counted rate-limit delays | Fixed in `delivery-worker.ts` (`rate_limited` skips `processedCount`) | PASS |
| 6 | Fair destination scheduling | Small destination makes progress despite noisy destination backlog | Remediated in `delivery-claimer.ts` with `ROW_NUMBER() OVER (PARTITION BY destination_id ...)` + `FOR UPDATE OF d SKIP LOCKED` | Code inspection + `typecheck`/`build` passed; live DB test pending | Fixed noisy-destination starvation | Remediated SQL claim + added test #12 in `integration-boundary.test.ts` | PARTIAL |
