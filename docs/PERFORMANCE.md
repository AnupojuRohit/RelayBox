# RelayBox — Local Performance & Load-Testing Report

**Report Date:** 2026-12-02  
**Tool:** `apps/api/src/scripts/load-test.ts` (`npm run load-test`)

---

## 1. Environment & Hardware

- **Operating System:** Microsoft Windows 11 Home Single Language `10.0.26300`
- **CPU:** 13th Gen Intel(R) Core(TM) i5-13420H (8 cores / 12 logical processors)
- **Memory:** 15.65 GB RAM
- **Node.js:** v24.22.3 / npm 11.2.0
- **Docker Configuration:** Docker 29.10.1 / Docker Compose v5.8.1 (`postgres:16-alpine` service in `docker-compose.yml`, port `5432`, volume `relaybox_pgdata`)
- **PostgreSQL Configuration:** Default `postgres:16-alpine` container settings (`max_connections = 100`)
- **Worker Configuration (Default):** `WORKER_POLL_INTERVAL_MS=2000`, `WORKER_BATCH_SIZE=10`, `WORKER_CONCURRENCY=5`, `WORKER_LEASE_TIMEOUT_MS=30000`, `DELIVERY_HTTP_TIMEOUT_MS=10000`

---

## 2. Test Parameters (Load-Test Harness Defaults)

- `--events`: `30`
- `--destinations`: `3`
- `--concurrency`: `5` concurrent event submissions
- `--worker-concurrency`: `5`
- `--rate-limit`: `6` requests/minute (Scenario C)
- `--duration-ms`: `30000`

---

## 3. Scenario Descriptions & Measured Results

> **Execution Blocker:** During this session, `com.docker.service` was `Stopped` and Docker Desktop could not be started from a non-elevated shell (`open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified`). Because PostgreSQL 16 runs inside Docker Compose, live database-backed load scenarios could not be executed and are marked **`NOT MEASURED`** below. No measurements have been fabricated.

| Scenario | Description | Status | Measured Results |
|---|---|---|---|
| **A. Normal workload** | Submit 30 events across 3 destinations; measure ingestion vs. delivery latency & throughput | **NOT MEASURED** | Blocked: Docker Desktop / PostgreSQL container not running |
| **B. Slow destination** | Receiver configured with `delay` (250ms); observe bounded worker concurrency & latency | **NOT MEASURED** | Blocked: Docker Desktop / PostgreSQL container not running |
| **C. Rate-limited destination** | Destination configured with `rateLimitRequestsPerMinute = 6`; verify outgoing rate & `rateLimitDelayCount` | **NOT MEASURED** | Blocked: Docker Desktop / PostgreSQL container not running |
| **D. Noisy destination** | 20+ events queued for Destination 0, 3 events for Destination 1; verify fair scheduling progress | **NOT MEASURED** | Blocked: Docker Desktop / PostgreSQL container not running |
| **E. Mixed failures** | Cycle receiver through `200`, `500`, `503`, `429`, `400`, `200`; measure retries & failure counts | **NOT MEASURED** | Blocked: Docker Desktop / PostgreSQL container not running |
| **F. Worker interruption** | Stop worker mid-batch, wait past `leaseTimeoutMs`, restart worker; observe lease recovery | **NOT MEASURED** | Blocked: Docker Desktop / PostgreSQL container not running |

---

## 4. Architectural Bottlenecks & Limitations

1. **PostgreSQL Polling Interval:** Workers poll every `WORKER_POLL_INTERVAL_MS` (default `2000ms`), introducing up to 2s idle pickup latency when queues are empty (unlike `LISTEN/NOTIFY` push wakeup).
2. **Per-Destination `FOR UPDATE` Rate-Limit Lock:** `reserveDestinationRateLimit` locks the `destinations` row per delivery attempt, serializing concurrent workers targeting the *same* destination (intentional for exactness, but caps single-destination throughput).
3. **Local Receiver Persistence:** `apps/receiver` writes `requests.json` synchronously on each webhook (`fs.writeFileSync` + `fs.renameSync`), which is suitable for local demos/tests but not high-throughput benchmarking.
4. **Local Laptop Scope:** Measurements from a single Windows laptop running Docker, API, Worker, and Receiver on loopback are strictly for local regression comparison and must not be extrapolated to production scale.

---

## 5. Reproduction Commands

Once Docker Desktop is running:

```powershell
# 1. Start PostgreSQL and apply migrations
npm run db:up
npm run prisma:migrate:deploy

# 2. Start API (Terminal 1) and Local Receiver (Terminal 2)
$env:ALLOW_PRIVATE_DESTINATIONS="true"
npm run dev
npm run receiver:dev

# 3. Run all 6 load-test scenarios (Terminal 3)
npm run load-test -- --scenario all --events 30 --destinations 3 --concurrency 5 --worker-concurrency 5
```
