# RelayBox Environment Preflight

**Snapshot:** 2026-12-02. Read-only checks; no environment files, database rows, migrations, services, or Docker volumes were changed. Secret values are omitted.

## Overall environment verdict

**READY WITH WARNINGS** for local verification. The root database URL matches the Compose tuple, PostgreSQL accepts connections, the local SSRF override is enabled, and the API, dashboard, and receiver readiness URLs returned HTTP 200. Docker publishes PostgreSQL on host loopback. The API-key pepper is absent and falls back to the fixed development value; this is local-only and not production-ready. Whether a usable API key exists was not checked because that would require reading database records beyond the permitted readiness check.

## Category results

| Category | Status | Evidence |
|---|---|---|
| PostgreSQL | PASS | URL tuple agrees with Compose settings; pg_isready accepted connections; API /health/db returned 200; host port is bound to 127.0.0.1. Password differs from the public example fallback; strength was not assessed. |
| API key security | WARNING | API_KEY_PEPPER is absent from root .env; local code uses a fixed development fallback. Production requires an explicit 32+ character value. Root .env is ignored and untracked. |
| Authentication/bootstrap | WARNING | Protected routes require scoped bearer keys. Bootstrap defaults false and key availability was not inspected. Production rejects bootstrap and requires a pepper. |
| CORS | PASS | Default localhost and 127.0.0.1 dashboard origins are allowed; no wildcard is used. CORS is not authentication. |
| Worker | PASS | No worker variables are explicitly present; source defaults are within validation limits. Worker is a separate host process, not a Compose service. Its heartbeat was not queried. |
| Receiver | WARNING | Receiver health returned 200; source default binds to loopback. The management UI/API is unauthenticated and local-only. JSON persistence may contain request headers and payloads. |
| Frontend | PASS | Defaults point to http://localhost:3000 and http://localhost:4000. No backend secrets are configured through NEXT_PUBLIC variables. |
| Private-destination testing | PASS, local only | ALLOW_PRIVATE_DESTINATIONS is explicitly true in the development .env. Production environment validation rejects true. |
| Docker/runtime | PASS | Compose configuration validates; PostgreSQL is running with loopback-only port mapping. API /health and /health/db, dashboard /, and receiver /health returned 200. |
| Migration state | NOT CHECKED | This read-only preflight did not query migration status or execute migrations. |

## Environment variable inventory

Present and valid refer to the current configuration or the source default. Values for credentials and secrets are not shown.

| Variable | Required | Present | Valid | Used by | Notes |
|---|---|---|---|---|---|
| POSTGRES_USER | Compose | Yes | Yes | Compose PostgreSQL | Matches DATABASE_URL username. |
| POSTGRES_PASSWORD | Compose | Yes | Present; strength not assessed | Compose PostgreSQL | Differs from the public development fallback. Keep database port loopback-only locally. |
| POSTGRES_DB | Compose | Yes | Yes | Compose PostgreSQL | Matches DATABASE_URL database. |
| POSTGRES_PORT | Compose | Yes | Yes | Compose host mapping | Matches DATABASE_URL port; mapped to 127.0.0.1. |
| DATABASE_URL | API/Prisma | Yes | Yes; readiness succeeded | API, Prisma | PostgreSQL URL with host, port, database, username, and password present. |
| PORT | Optional | Yes | Yes | API | 3000. |
| HOST | Optional | Yes | Yes | API | Loopback bind in current root .env. |
| NODE_ENV | Optional | Yes | Yes | API | development. |
| LOG_LEVEL | Optional | Yes | Yes | API | Valid configured level. |
| API_KEY_PEPPER | Production required | No | No for production | API key hashing | Local fixed fallback applies. Changing pepper after issuing keys invalidates them. |
| DEV_BOOTSTRAP_API_KEY | Optional | No | Safe default false | API key bootstrap | Must be explicitly true outside production and only works while no key rows exist. |
| ALLOW_PRIVATE_DESTINATIONS | Optional | Yes | Yes for local development | API and worker SSRF checks | True in local development; production rejects true. |
| CORS_ORIGIN | Optional | No | Yes by code default | API CORS | Defaults to localhost and 127.0.0.1 on port 3001. |
| WORKER_POLL_INTERVAL_MS | Optional | No | Yes by default: 2000 ms | Worker | Valid range 100–60000 ms. |
| WORKER_BATCH_SIZE | Optional | No | Yes by default: 10 | Worker | Valid range 1–100. |
| WORKER_CONCURRENCY | Optional | No | Yes by default: 5 | Worker | Valid range 1–50. |
| WORKER_LEASE_TIMEOUT_MS | Optional | No | Yes by default: 30000 ms | Worker | Valid range 1000–300000 ms. |
| DELIVERY_HTTP_TIMEOUT_MS | Optional | No | Yes by default: 10000 ms | Worker | Valid range 500–60000 ms. |
| DELIVERY_MAX_ATTEMPTS | Optional | No | Parsed, but ineffective | Environment schema | Not consumed during delivery creation; Delivery database default is five. |
| DELIVERY_BASE_RETRY_DELAY_MS | Optional | No | Yes by default: 1000 ms | Worker | Valid range 100–60000 ms. |
| WORKER_HEARTBEAT_INTERVAL_MS | Optional | No | Yes by default: 10000 ms | Worker | Valid range 1000–60000 ms. |
| RECEIVER_PORT | Optional | No | Yes by default: 4000 | Receiver | Receiver process setting; not loaded from root .env. |
| RECEIVER_HOST | Optional | No | Yes by default: 127.0.0.1 | Receiver | Receiver process setting; not loaded from root .env. |
| RECEIVER_LOG_LEVEL | Optional | No | Yes by default: info | Receiver | Receiver process setting. |
| NEXT_PUBLIC_API_URL | Optional | No | Yes by default: http://localhost:3000 | Web browser client | apps/web/.env.local.example documents overrides. |
| NEXT_PUBLIC_RECEIVER_URL | Optional | No | Yes by default: http://localhost:4000 | Web browser client | apps/web/.env.local.example documents overrides. |
| TEST_DATABASE_URL | Tests only | No | Derived test DB guard applies | API tests | Test mode derives a _test database from DATABASE_URL unless overridden. |
| RELAYBOX_API_KEY | Example/load-test only | No | Not applicable | SDK/load test process | Supply only in the invoking process; never put in NEXT_PUBLIC settings. |
| Receiver signingSecret | Local receiver config | Present | Present; value withheld | Receiver HMAC verification | Stored in ignored local data. Timestamp tolerance is 300 seconds. |
| Circuit/rate settings | Per destination | N/A | N/A | PostgreSQL Destination row | Configured per destination, not through environment variables. |

## Findings and safe manual actions

### Required before local end-to-end walkthrough

1. Confirm a usable API key is available with the scopes needed by the dashboard and event request. Key-table contents were not read. If no key is available, bootstrap requires an empty table and an explicit local DEV_BOOTSTRAP_API_KEY=true setting.
2. Keep ALLOW_PRIVATE_DESTINATIONS=true limited to the trusted development instance. It is required for loopback receiver delivery and rejected in production.

### Recommended before production use

1. Configure a stable private API_KEY_PEPPER of at least 32 characters before issuing production keys. Plan to reissue keys if the pepper changes.
2. Use a strong private PostgreSQL credential for shared deployments and update the PostgreSQL role and DATABASE_URL consistently.
3. Treat DELIVERY_MAX_ATTEMPTS as an implementation gap until it is consumed by delivery creation; current rows use the database default of five.
4. Keep the receiver on loopback. Its management endpoints do not require authentication, and its JSON files retain request data.

## Runtime evidence

- Docker Engine was available; docker compose config --quiet succeeded.
- docker compose ps showed PostgreSQL running with 127.0.0.1:5432 mapped to container port 5432.
- docker exec relaybox-postgres pg_isready reported accepting connections.
- HTTP checks: API /health 200, API /health/db 200, frontend / 200, receiver /health 200.
- Root .env is ignored by Git and is not tracked. Its values were never printed.
- No migrations, database mutations, service starts/stops, credential changes, or environment-file edits were performed.
