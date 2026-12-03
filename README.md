# RelayBox

RelayBox is a developer-facing webhook delivery platform built as a clean, reliable **modular monolith** backed by **PostgreSQL 16**, **Prisma 6**, **Fastify**, and **TypeScript**.

RelayBox accepts application events, durably records delivery work, and sends signed webhooks to registered HTTP endpoints. It keeps ingestion separate from slow network calls, tracks each attempt, and retries selected failures.

Webhook delivery is difficult because a receiver may be slow or unavailable, requests may be duplicated, and a worker can stop between sending a request and recording its outcome. RelayBox demonstrates durable state, concurrency control, idempotency, retry scheduling, destination health controls, and operational tooling in one repository.

It is a single-workspace modular monolith with separately running API and worker processes. PostgreSQL is the durable source of truth. It is not a multi-tenant hosted service or a claim of production readiness.

## First-Time Setup (Only Once)

Complete this section for a new checkout or a newly initialized database. Afterward, use [Running RelayBox Every Time](#running-relaybox-every-time) for ordinary starts.

### Requirements

- Git
- Node.js 22 (the CI baseline) and npm 9 or newer (the lockfile uses format v3)
- Docker Desktop with Docker Compose v2 (`docker compose`), running

### Clone and install

In PowerShell, run these commands from the directory where you want the repository:

```powershell
git clone https://github.com/AnupojuRohit/RelayBox.git
Set-Location RelayBox
npm ci
Copy-Item .env.example .env
```

### Configure the local environment

Open `.env` and check these settings before starting PostgreSQL:

- Keep `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, and `POSTGRES_PORT` consistent with `DATABASE_URL`. Compose requires all four `POSTGRES_*` values; the API and Prisma require `DATABASE_URL`.
- Use a private local database password, and do not commit `.env`.
- Keep `NODE_ENV=development`. Set `ALLOW_PRIVATE_DESTINATIONS=true` only for this local demo so the API can send to the loopback Local Receiver. This relaxes destination URL protections; do not use it in production. Set it back to `false` when local loopback delivery is no longer needed.
- Set `API_KEY_PEPPER` to a stable, private value of at least 32 characters. Keep it unchanged while keys exist: changing it makes existing API keys unusable. Production requires it; local development has a code fallback.

The receiver uses its built-in defaults (`127.0.0.1:4000`) and saves its configuration and request history under `apps/receiver/data/`; it does not read settings from the root `.env`.

### Start PostgreSQL and initialize the database

From the repository root, start the Compose database, generate the Prisma client, and apply the checked-in migrations:

```powershell
docker compose up -d
npm run prisma:generate
npm run prisma:migrate:deploy
```

Run Prisma generation and migrations for a fresh database, and apply migrations again only when a later application update adds migrations. Ordinary restarts do not require database initialization.

### Create the first dashboard API key

With PostgreSQL running and migrations applied, create a key using the [key recovery command](#generating-or-recovering-an-api-key). The API and dashboard do not need to be running for this command. Copy the printed secret immediately and keep it in a password manager or another secure store; the database stores a hash, not a recoverable secret.

### Start the services and finish dashboard setup

Start the five processes using the next section, [Running RelayBox Every Time](#running-relaybox-every-time). Then:

1. Open [Developer & API Keys](http://localhost:3001/developer), enter the key created above, and connect the dashboard. The dashboard keeps the key in memory, so you may need to enter it again after refreshing or reopening the browser.
2. Open [Destinations](http://localhost:3001/destinations), choose **Use Local Receiver URL**, and register `http://127.0.0.1:4000/webhook`.
3. Copy the destination signing secret shown after creating the destination. Open the [Local Receiver](http://127.0.0.1:4000), enter that secret in **Destination Signing Secret**, and click **Apply Config**. Do not put the signing secret in the README or source control.

The destination/API-key records are stored in PostgreSQL. The receiver's signing secret and request history are stored locally under `apps/receiver/data/`. Both persist across ordinary restarts; reconfigure only if you intentionally remove or replace that data.

## Running RelayBox Every Time

After first-time setup, open **five PowerShell terminals**, each with the repository root as its working directory. Run exactly one command per terminal:

| Terminal | Purpose | Command |
|---|---|---|
| 1 | Database | `docker compose up -d` |
| 2 | API | `npm run dev` |
| 3 | Background Worker | `npm run worker:dev` |
| 4 | Frontend | `npm run web:dev` |
| 5 | Local Receiver | `npm run receiver:dev` |

Terminals 2–5 each run a long-lived foreground process. Terminal 1 starts PostgreSQL as a detached Docker container (`-d`) and returns to a prompt; leave that container running. Keep all five terminal windows open during the demo. Once the services have started, open the dashboard:

- Dashboard: [http://localhost:3001](http://localhost:3001)
- Developer & API Keys: [http://localhost:3001/developer](http://localhost:3001/developer)
- Destinations: [http://localhost:3001/destinations](http://localhost:3001/destinations)
- Local Receiver: [http://127.0.0.1:4000](http://127.0.0.1:4000)

PostgreSQL data, API keys, and destinations persist across ordinary restarts. The dashboard keeps the entered API key in browser memory only, so enter the existing key again if prompted after a refresh or browser restart. **Do not generate another key during normal startup.** Do not rerun migrations, builds, tests, or database initialization every time; those are for first-time setup, a relevant code change, a new migration, or a specific recovery need.

The API is separate from the frontend. Opening `http://localhost:3000/` may return `Route GET:/ not found`; this is a harmless response because the API does not serve the dashboard. Use `http://localhost:3001` for the frontend.

## Generating or Recovering an API Key

This is an additional recovery/administrative command, **not a sixth everyday startup step**. Run it from the repository root only when the existing secret is lost or a replacement is required, with PostgreSQL available and the schema migrated:

```powershell
npm --workspace=@relaybox/api exec tsx -- scripts/create-local-key.ts
```

The script creates a new API key record and stores its hash in PostgreSQL. It prints the actual secret once; copy it at generation time and store it securely. The original secret cannot be recovered from its database hash. Enter the new key in the dashboard's Developer & API Keys page. Do not paste real keys into this README, other documentation, or source control. This creates an additional key; revoke an old key through the dashboard if it should no longer be valid.

## Stopping RelayBox

Press `Ctrl+C` in the API, worker, frontend, and receiver terminals to stop those processes. If you also want to stop PostgreSQL, run this from the repository root:

```powershell
docker compose stop postgres
```

This stops the database container without deleting its data. Do not remove Docker volumes or reset the database as part of ordinary shutdown.

## Troubleshooting

| Symptom | Check |
|---|---|
| Port already in use | Free the default port by stopping the conflicting process. API (`PORT`), receiver (`RECEIVER_PORT`), and PostgreSQL (`POSTGRES_PORT`) can be configured; keep related URLs and `DATABASE_URL` consistent if you change them. Defaults are API `3000`, dashboard `3001`, receiver `4000`, and PostgreSQL `5432`. |
| PostgreSQL unavailable | Ensure Docker Desktop is running and start the database with `docker compose up -d`. Check that `.env` `DATABASE_URL` matches the Compose database settings; the API also exposes `/health/db`. |
| API returns 401 or 403 | `401` means the bearer key is missing, invalid, or revoked. `403` means a valid key lacks the required scope. Enter the existing key in the dashboard; generate a replacement only if the secret was lost. |
| Dashboard says a valid API key is required | Enter the existing key on [Developer & API Keys](http://localhost:3001/developer). The key is memory-only and is cleared by a browser refresh. Confirm the API is running on port `3000`. |
| Frontend cannot be reached | Check the `npm run web:dev` terminal and open [http://localhost:3001](http://localhost:3001). |
| Local Receiver cannot be reached | Check the `npm run receiver:dev` terminal and open [http://127.0.0.1:4000](http://127.0.0.1:4000). The receiver binds to loopback by default. |
| Worker is not processing deliveries | Check the `npm run worker:dev` terminal and PostgreSQL availability. Confirm an active destination exists and that the event was ingested after it was active; retry delays and an open circuit can defer delivery. There is no separate scheduler process. |

For more detailed operational troubleshooting, see [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

```mermaid
flowchart LR
  Client[Calling application] -->|Scoped bearer key and event| API[Fastify API]
  Dashboard[Next.js dashboard] -->|CORS and API key| API
  API -->|Validate and authorize| Routes[Domain routes]
  Routes -->|One transaction| DB[(PostgreSQL)]
  Worker[Delivery worker] -->|Poll, recover, claim with SKIP LOCKED| DB
  Worker -->|Validate URL, sign, send HTTP POST| Target[Webhook endpoint]
  Target -->|HTTP outcome| Worker
  Worker -->|Delivery and attempt updates| DB
  Receiver[Local receiver] -. demo endpoint .-> Worker
```

## Capabilities

- **Destination Management API & UI**: Register, list, inspect, update, test synthetically (`POST /destinations/:id/test`), and soft-delete webhook endpoints without losing historical delivery records.
- **Event Ingestion & Replay**: Transactional event persistence (`POST /events`) with `Idempotency-Key` deduplication, paginated event explorer (`GET /events`), and non-destructive event replay (`POST /events/:id/replay`).
- **PostgreSQL-Backed Delivery Worker**: Separate worker process (`npm run worker`) using `FOR UPDATE SKIP LOCKED` for safe concurrent job claiming, lease-timeout recovery, and persisted `WorkerHeartbeat` tracking.
- **Reliable HTTP Delivery & Manual Retry**: HTTP POST delivery with configurable timeouts, HMAC-SHA256 signing (`X-RelayBox-Signature`), exponential backoff retries, full `DeliveryAttempt` audit history, and safe manual retry (`POST /deliveries/:id/retry`).
- **Next.js Developer Dashboard (`apps/web`)**: Real-time operational metrics (`GET /metrics`), time-series delivery charts, failure classifications, explorers, and system health (`GET /health/system`).
- **Local Webhook Receiver (`apps/receiver`)**: Standalone test consumer with JSON-file persistence, HMAC-SHA256 signature verification, and HTTP response/delay/timeout simulation.
- **SSRF Protection**: Rejects unsafe schemes, localhost/loopback, private/CGNAT/link-local IPv4 & IPv6 ranges, and pins the resolved IP address at connection time to mitigate DNS rebinding.
- **Phase 5 Hardening**: Typed startup configuration, structured Fastify and worker logging, request correlation IDs, database readiness waiting, a lockfile-based GitHub Actions pipeline, and expanded verification coverage.
- **Phase 6 Delivery Controls**: Destination-specific PostgreSQL-backed per-minute rate limits, bounded worker concurrency, lease recovery, fair interleaving across destinations, and real heartbeat capacity metrics.

## Delivery lifecycle

```mermaid
flowchart TD
  A[Event request] --> B{Idempotency key exists?}
  B -->|yes| C[Return stored event and deliveries]
  B -->|no| D[Transaction stores event and pending deliveries]
  D --> E[Return 202 Accepted]
  D --> F[Worker poll and stale lease recovery]
  F --> G[Claim due rows with SKIP LOCKED]
  G --> H{Circuit and rate limit allow attempt?}
  H -->|no| I[Defer delivery until eligible]
  I --> F
  H -->|yes| J[Validate, sign, and send HTTP POST]
  J --> K{Response}
  K -->|2xx| L[Record attempt and mark SUCCEEDED]
  K -->|Retryable and attempts remain| M[Record attempt and schedule backoff]
  M --> F
  K -->|Permanent or exhausted| N[Record attempt and mark FAILED]
```

### Data model

```mermaid
erDiagram
  EVENT ||--o{ DELIVERY : schedules
  DESTINATION ||--o{ DELIVERY : receives
  DELIVERY ||--o{ DELIVERY_ATTEMPT : records
  EVENT {
    string id PK
    string type
    json payload
    string idempotency_key UK
  }
  DESTINATION {
    string id PK
    string url
    string secret
    boolean is_active
    enum circuit_state
  }
  DELIVERY {
    string id PK
    string event_id FK
    string destination_id FK
    enum status
    int attempt_count
    datetime next_attempt_at
    datetime locked_at
  }
  DELIVERY_ATTEMPT {
    string id PK
    string delivery_id FK
    int attempt_number
    int http_status
  }
  API_KEY {
    string id PK
    string prefix UK
    string secret_hash
    string[] scopes
  }
  WORKER_HEARTBEAT {
    string id PK
    string status
    datetime last_heartbeat_at
  }
```

Events have many deliveries; each delivery belongs to one event and destination and can have many attempts. Event idempotency keys are unique when supplied. Delivery-attempt numbers are unique per delivery. Destinations are soft-deleted so delivery history remains. The schema also contains SystemCheck, which is not used in the current request flow. See [Architecture](docs/ARCHITECTURE.md) for indexes and implementation details.

## Engineering decisions

- **Transactional ingestion:** event insertion and delivery creation share one database transaction. A failed transaction cannot leave a partially fanned-out event.
- **Idempotency:** a PostgreSQL unique constraint is the concurrency-safe guard. Reusing a key with different payload returns the original stored event; clients should use a new key for a new logical event.
- **PostgreSQL work queue:** workers use row locking and SKIP LOCKED to avoid claiming the same row. Polling keeps infrastructure small but uses database capacity and adds polling latency.
- **Lease recovery:** claimed rows record worker and lock time. A later poll recovers expired PROCESSING rows after a crash. A crash after HTTP success but before recording the outcome can cause a duplicate send, so delivery is at-least-once.
- **Retry policy:** HTTP 408/429/5xx and transport failures retry with exponential delay capped at one hour. Other 4xx, 3xx, SSRF rejection, and inactive destinations are permanent failures. No jitter is currently applied.
- **Destination controls:** per-minute rate reservations defer work without an HTTP attempt. CLOSED, OPEN, and HALF_OPEN circuit states are stored per destination; only selected remote failures count toward opening.
- **Authentication and signing:** API bearer keys are scoped; API key secrets are stored as peppered HMAC digests. Outbound webhook HMAC signs the timestamp plus the raw body. The local receiver uses constant-time digest comparison.
- **SSRF protection:** DNS answers are checked and the selected IP is pinned to the socket. Redirects are not followed. Private destinations default off and production rejects the local override.

## Verified technology stack

Versions are from package-lock.json or CI configuration. The workflow uses Node.js 22; package.json does not declare an engines minimum. The current local audit runtime is Node.js 24.22.3.

| Technology | Verified version/source | Purpose | Engineering reason |
|---|---|---|---|
| Node.js | CI baseline 22 | Runtime for API, worker, receiver, and tools | One runtime across server-side workspaces. |
| TypeScript | 5.9.3 locked | API, worker, receiver, web, SDK | Shared types across domain and integration code. |
| Fastify | 5.12.8 locked | API and local receiver | HTTP routing and request lifecycle. |
| PostgreSQL | 16 Alpine image | Durable state and worker coordination | Transactions, constraints, row locks, atomic claims. |
| Prisma | 6.19.3 locked | Schema, migrations, typed data access | Keeps relational data shape close to application code. |
| Next.js | 15.5.29 locked | Dashboard | App Router for the operational UI. |
| React | 19.3.1 locked | Dashboard components | Interactive event and delivery views. |
| Docker Compose | Audited with 5.8.1 | Local PostgreSQL | Reproducible local infrastructure and readiness check. |

PostgreSQL is used as both the durable store and coordination mechanism. API and worker are separate processes in one modular monolith. There is no external queue service or scheduler.

## Project Structure

```text
Relaybox/
├── apps/
│   ├── api/
│   │   ├── prisma/
│   │   │   ├── migrations/
│   │   │   └── schema.prisma
│   │   ├── src/
│   │   │   ├── app.ts
│   │   │   ├── server.ts
│   │   │   ├── worker.ts
│   │   │   ├── env.ts
│   │   │   ├── db.ts
│   │   │   ├── routes.ts
│   │   │   ├── lib/
│   │   │   │   ├── crypto.ts
│   │   │   │   ├── errors.ts
│   │   │   │   └── url-security.ts
│   │   │   └── modules/
│   │   │       ├── destinations/
│   │   │       ├── events/
│   │   │       └── deliveries/
│   │   └── test/
│   └── web/
├── docs/
│   ├── API.md
│   └── ARCHITECTURE.md
├── docker-compose.yml
├── package.json
├── .env.example
└── README.md
```

The workspaces also include apps/receiver for local webhook testing and packages/sdk for a TypeScript client. The examples and docs directories provide integration samples and engineering references.

## Development verification (optional)

```bash
npm run typecheck
npm run build
npm test
```

Tests refuse to use the development database. For a fresh local setup, create an isolated test database once before the first test run:

```powershell
$dbUser = Read-Host 'PostgreSQL role name'
$testDatabaseName = 'relaybox_test'
docker exec relaybox-postgres createdb -U $dbUser $testDatabaseName
$secureTestUrl = Read-Host 'Dedicated test database URL' -AsSecureString
$env:DATABASE_URL = [System.Net.NetworkCredential]::new('', $secureTestUrl).Password
npm run prisma:migrate:deploy
Remove-Item Env:DATABASE_URL
npm test
```

## Environment variable reference

| Variable | Purpose | Required/default | Example placeholder | Sensitive |
|---|---|---|---|---|
| POSTGRES_USER | Compose database user | Compose requires it | <YOUR_DB_USER> | Yes |
| POSTGRES_PASSWORD | Compose database password | Compose requires it | <YOUR_DATABASE_PASSWORD> | Yes |
| POSTGRES_DB | Database initialized by Compose | Compose requires it | <YOUR_DATABASE_NAME> | No |
| POSTGRES_PORT | Host port mapped to PostgreSQL 5432 | Compose requires it | <YOUR_DB_PORT> | No |
| DATABASE_URL | Prisma/API PostgreSQL connection string | Required by API; no default | postgresql://<USER>:<PASSWORD>@localhost:<PORT>/<DATABASE>?schema=public | Yes |
| PORT | API listen port | Optional; default 3000 | <API_PORT> | No |
| HOST | API bind address | Optional; schema default 0.0.0.0, use 127.0.0.1 locally | 127.0.0.1 | No |
| NODE_ENV | Runtime mode | Optional; default development | development | No |
| LOG_LEVEL | API log verbosity | Optional; default info | info | No |
| API_KEY_PEPPER | HMAC key for API-key digest storage | Required in production; no production default | <PRIVATE_32_PLUS_CHARACTER_SECRET> | Yes |
| DEV_BOOTSTRAP_API_KEY | Opt-in initial key route outside production | Code default false; table template may opt in; key table must be empty | true for local onboarding only | No |
| ALLOW_PRIVATE_DESTINATIONS | Local/private webhook target override | Default false; production rejects true | true only for local development | Security-sensitive |
| CORS_ORIGIN | Comma-separated allowed browser origins | Defaults to localhost and 127.0.0.1 on port 3001 | http://localhost:3001,http://127.0.0.1:3001 | No |
| WORKER_POLL_INTERVAL_MS | Delay between worker polls | Optional; default 2000 ms | <MILLISECONDS> | No |
| WORKER_BATCH_SIZE | Maximum rows claimed per poll | Optional; default 10 | <COUNT> | No |
| WORKER_CONCURRENCY | Maximum active delivery attempts per worker | Optional; default 5 | <COUNT> | No |
| WORKER_LEASE_TIMEOUT_MS | Lease expiration and stale claim recovery interval | Optional; default 30000 ms | <MILLISECONDS> | No |
| DELIVERY_HTTP_TIMEOUT_MS | Outbound destination request timeout | Optional; default 10000 ms | <MILLISECONDS> | No |
| DELIVERY_MAX_ATTEMPTS | Parsed but unused by delivery creation | Optional; each new Delivery defaults to 5 in the database | <COUNT> | No |
| DELIVERY_BASE_RETRY_DELAY_MS | Base exponential retry delay | Optional; default 1000 ms | <MILLISECONDS> | No |
| WORKER_HEARTBEAT_INTERVAL_MS | Worker heartbeat write interval | Optional; default 10000 ms | <MILLISECONDS> | No |
| RECEIVER_PORT | Local receiver port | Optional; default 4000 | <RECEIVER_PORT> | No |
| RECEIVER_HOST | Local receiver bind address | Optional; default 127.0.0.1 | 127.0.0.1 | No |
| RECEIVER_LOG_LEVEL | Receiver log verbosity | Optional; default info | info | No |
| NEXT_PUBLIC_API_URL | Browser-visible API base URL | Optional; default http://localhost:3000 | http://localhost:<API_PORT> | No |
| NEXT_PUBLIC_RECEIVER_URL | Browser-visible receiver URL | Optional; default http://localhost:4000 | http://localhost:<RECEIVER_PORT> | No |
| TEST_DATABASE_URL | Explicit isolated test database override | Optional; otherwise derived from DATABASE_URL with _test suffix | Local test-only PostgreSQL URL | Yes |
| RELAYBOX_API_KEY | API key used by load-test/SDK examples | Needed only for those processes | <LOCAL_SCOPED_API_KEY> | Yes |

API and database variables are read from root .env. Receiver settings are process environment values and are not loaded from root .env. Frontend overrides belong in apps/web/.env.local. Never put credentials or backend secrets in NEXT_PUBLIC variables. Receiver signing secret and response simulation are stored in ignored local data. Circuit/rate thresholds are configured per destination, not through environment variables. See [the redacted environment audit](docs/ENVIRONMENT_PREFLIGHT.md).

## Dashboard workflow

| Page | What it is for |
|---|---|
| Overview | Delivery counts, success rate, latency, volume, failures, and recent activity. |
| Events | Search events, inspect payload/delivery state, and replay to active destinations. |
| Destinations | Create, update, soft-delete, test, and configure per-destination controls. |
| Deliveries | Filter statuses/errors, inspect attempts, and retry eligible failures. |
| System Health | API/database readiness and worker heartbeat/capacity. |
| Developer & API Keys | Connect dashboard, create/revoke scoped keys, and open API docs. The key is memory-only and clears on refresh. |
| Local Receiver | Inspect received requests/signature state and simulate response outcomes. Management routes are unauthenticated; keep it local. |

Local URLs: dashboard http://localhost:3001, API http://localhost:3000, receiver http://localhost:4000, Swagger UI http://localhost:3000/docs, OpenAPI YAML http://localhost:3000/openapi.yaml.

## API routes and authorization

Routes have no /api prefix. Full schemas and examples are in [docs/API.md](docs/API.md) and [docs/openapi.yaml](docs/openapi.yaml).

| Method/path | Scope | Purpose |
|---|---|---|
| GET /health, GET /health/db | Public | API liveness and PostgreSQL readiness |
| POST /api-keys/bootstrap | Local opt-in; no key | First key only outside production and while key table is empty |
| POST /api-keys, DELETE /api-keys/:id | keys:write | Create and revoke keys |
| GET /api-keys | keys:read | List key metadata |
| POST /events, POST /events/:id/replay | events:write | Ingest or replay events |
| GET /events, GET /events/:id | events:read | Search and inspect events |
| POST/GET/PATCH/DELETE /destinations and test/reset actions | destinations:write for mutations; destinations:read for reads | Manage and probe destinations |
| GET /deliveries, GET /deliveries/:id | deliveries:read | Inspect delivery and attempts |
| POST /deliveries/:id/retry | deliveries:write | Retry eligible FAILED delivery |
| GET /metrics, GET /health/system | operations:read | Metrics and system health |

Invalid/missing bearer keys return 401. A valid key without the required scope returns 403. CORS is browser policy, not authentication. RelayBox has no inbound API rate limiter.

## End-to-end demo

1. Complete [first-time setup](#first-time-setup-only-once), then start the five terminals in [Running RelayBox Every Time](#running-relaybox-every-time).
2. Create the first key with the recovery command if needed, then enter it on the Developer page. The script grants the local key all API scopes and prints its secret only once.
3. Create a destination with the local receiver URL. Copy its one-time whsec signing secret into the receiver UI.
4. Securely prompt for a key and submit a sample event:

```powershell
$secureKey = Read-Host 'RelayBox API key' -AsSecureString
$apiKey = [System.Net.NetworkCredential]::new('', $secureKey).Password
$headers = @{ Authorization = "Bearer $apiKey"; 'Idempotency-Key' = 'portfolio-order-1001' }
$body = @{ type = 'order.created'; payload = @{ orderId = 'ord_demo_1001'; amountCents = 4900 } } | ConvertTo-Json -Depth 8
$result = Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/events' -Headers $headers -ContentType 'application/json' -Body $body
$result | Select-Object deduplicated, deliveriesCreated, event
```

5. Inspect event and delivery status, then confirm Signature Valid in the receiver.
6. Set receiver mode to HTTP 500, send a different event with a new idempotency key, then restore HTTP 200 before attempts exhaust. Inspect retry history and eventual delivery; exact timing depends on configuration.
7. Resubmit the first event with its same idempotency key. The API returns the stored event and creates no new deliveries.

See [docs/DEMO.md](docs/DEMO.md) for the full walkthrough.

## Limitations

- Single workspace without tenant/user identity; worker uses polling.
- At-least-once delivery in crash windows; consumers should deduplicate.
- No inbound API rate limit, per-key quotas, automatic key expiry/rotation, or TLS termination.
- Destination signing secrets are stored in PostgreSQL without application-level encryption.
- Receiver management routes are unauthenticated; local JSON can contain request data.
- No production-scale, penetration, chaos, or deployment validation is claimed.
- DELIVERY_MAX_ATTEMPTS is parsed but unused; new delivery rows default to five attempts.

## Engineering Decisions & Interview Discussion

Discuss PostgreSQL-backed scheduling, separating ingestion from network work, unique constraints for idempotency, row locks/leases for workers, at-least-once semantics, retry and circuit behavior, HMAC verification, DNS validation/pinning for SSRF mitigation, and database failure handling. See [docs/INTERVIEW_GUIDE.md](docs/INTERVIEW_GUIDE.md) for implementation-specific answers.

## Screenshots, contributing, and license

No screenshots are included. Capture real dashboard, event, delivery, receiver-signature, and destination views as described in [docs/screenshots/README.md](docs/screenshots/README.md).

See [CONTRIBUTING.md](CONTRIBUTING.md) for the verification workflow. No LICENSE file exists; choose one before inviting external contributions or reuse.


## Documentation

- [Architecture and engineering decisions](docs/ARCHITECTURE.md)
- [API reference](docs/API.md) and [OpenAPI contract](docs/openapi.yaml)
- [Security notes](docs/SECURITY.md)
- [Integration demo](docs/DEMO.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Interview guide](docs/INTERVIEW_GUIDE.md)
- [Environment preflight](docs/ENVIRONMENT_PREFLIGHT.md)
- [Performance report](docs/PERFORMANCE.md)
- [Release readiness](docs/RELEASE_READINESS.md)
- [Circuit breaker design](docs/CIRCUIT_BREAKER.md)
- [TypeScript SDK](packages/sdk/README.md)
- [Screenshots to capture](docs/screenshots/README.md)
- [Contributing](CONTRIBUTING.md)
- [Interactive API reference](http://localhost:3000/docs), available when the API is running

No screenshots or LICENSE file are included. Choose a license before inviting external contributions or reuse.
