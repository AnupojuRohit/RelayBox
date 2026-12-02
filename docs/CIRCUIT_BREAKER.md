# RelayBox — Destination Circuit Breaker (Phase 7)

## 1. Overview

RelayBox uses a **destination-level** circuit breaker persisted in PostgreSQL (`destinations` table) to isolate repeatedly failing webhook endpoints, avoid wasting worker concurrency, and prevent unnecessary HTTP requests while preserving all queued deliveries and historical `DeliveryAttempt` records.

---

## 2. State Machine

```mermaid
stateDiagram-v2
  [*] --> CLOSED
  CLOSED --> OPEN: Consecutive remote failures >= circuitFailureThreshold
  OPEN --> HALF_OPEN: circuitOpenUntil <= NOW() (probe slot reserved)
  HALF_OPEN --> CLOSED: Consecutive probe successes >= circuitSuccessThreshold
  HALF_OPEN --> OPEN: Probe fails with remote failure
  OPEN --> CLOSED: POST /destinations/:id/circuit/reset
  HALF_OPEN --> CLOSED: POST /destinations/:id/circuit/reset
```

- **`CLOSED`**: Normal operation. Consecutive remote failures increment `circuit_consecutive_failures`; any HTTP 2xx success resets `circuit_consecutive_failures` to `0`.
- **`OPEN`**: Destination is protected until `circuit_open_until`. `claimPendingDeliveries` skips `OPEN` destinations whose `circuit_open_until > NOW()`, so eligible deliveries remain `PENDING` without creating fake `DeliveryAttempt` rows or consuming worker slots.
- **`HALF_OPEN`**: When `circuit_open_until <= NOW()`, workers reserve up to `circuit_half_open_max_probes` concurrent probe slots via `reserveCircuitBreakerSlot`. If `circuit_success_threshold` consecutive probes succeed, the circuit transitions to `CLOSED`. Any qualifying remote failure immediately reopens the circuit.

---

## 3. Failure Classification

| Error Code | Counts Toward Opening? | Rationale |
|---|---|---|
| `CONNECTION_ERROR`, `DNS_ERROR`, `TIMEOUT`, `HTTP_5XX`, `HTTP_408` | **Yes** | Indicates remote endpoint unavailability or transport failure |
| `HTTP_429` | **No** | Remote endpoint is alive and actively throttling; handled by backoff & rate limits |
| `HTTP_4XX` (other than 408/429), `HTTP_3XX` | **No** | Client/payload configuration error, not remote server outage |
| `SSRF_BLOCKED`, `DESTINATION_INACTIVE` | **No** | Local security/lifecycle validation, not remote endpoint health |

---

## 4. PostgreSQL Coordination & Crash Recovery

- **Pre-claim filtering**: `claimPendingDeliveries` joins `destinations` and filters out `OPEN` circuits with `circuit_open_until > NOW()` and `HALF_OPEN` circuits with full, non-expired probe slots.
- **Atomic reservation**: `reserveCircuitBreakerSlot` locks the `destinations` row with `FOR UPDATE` before sending the HTTP request, transitioning `OPEN -> HALF_OPEN` when `circuit_open_until <= NOW()` and incrementing `circuit_half_open_in_flight`.
- **No long-running TX around HTTP**: The `FOR UPDATE` statement completes before `sendWebhookHttpRequest` runs.
- **Crash recovery**: Each probe reservation records `circuit_half_open_probe_reserved_at`. If a worker crashes mid-probe, reservations older than `leaseTimeoutMs` automatically expire and are reclaimed so a destination cannot get stuck in `HALF_OPEN`.

---

## 5. Configuration & API

Destination-level fields (persisted in PostgreSQL):
- `circuitFailureThreshold` (`1..100`, default `5`)
- `circuitOpenDurationMs` (`1000..3600000`, default `60000`)
- `circuitHalfOpenMaxProbes` (`1..20`, default `3`)
- `circuitSuccessThreshold` (`1..20`, default `2`)

Endpoints:
- `POST /destinations` & `PATCH /destinations/:id`: configure circuit settings.
- `GET /destinations/:id`: returns `health` (`HEALTHY | DEGRADED | OPEN_CIRCUIT | RECOVERING | UNKNOWN`) and `circuit` state/config (omitting internal `in_flight` and `probe_reserved_at` fields).
- `POST /destinations/:id/circuit/reset`: administrative reset to `CLOSED`.
