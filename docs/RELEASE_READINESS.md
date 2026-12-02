# Release Readiness

**Audit date:** 2026-12-02. Evidence was collected from this repository and local PostgreSQL 16 runtime. This is a single-workspace local MVP audit, not a production capacity assessment or penetration test.

## Requirements matrix

| Phase | Feature | Expected behavior | Actual behavior observed | Verification / evidence | Result | Remaining issue |
|---|---|---|---|---|---|---|
| 1 | Destination CRUD and secrets | CRUD, soft delete, signing secret shown once | Create/list/detail/update/delete behavior covered; public destination selectors omit signing secret | `test/destinations.test.ts`; `test/integration-boundary.test.ts` | PASS | Browser CRUD walkthrough not performed |
| 1 | Event ingestion, transactions, idempotency | Persist event and deliveries atomically; duplicates do not enqueue twice | New event returns 202; duplicate key returns 200 and original event; event/delivery rows persisted | `test/events.test.ts`; `test/integration-boundary.test.ts`; SDK HTTP integration | PASS | Idempotency keys are global and do not compare duplicate payloads |
| 1 | Validation, pagination, filtering, indexes | Reject malformed input; bounded page queries and DB constraints | Zod schemas, pagination and Prisma unique/index constraints exercised in API tests | `events`, `destinations`, `phase3-4` tests; Prisma schema/migrations | PASS | Some filter combinations have no dedicated assertion |
| 2 | Claiming, HTTP delivery, HMAC | Atomic claims, real HTTP POST, signed raw body | PostgreSQL `FOR UPDATE SKIP LOCKED`; receiver persisted exact raw body and marked signature valid | `test/delivery-engine.test.ts`; `test/integration-boundary.test.ts` | PASS | No penetration test performed |
| 2 | SSRF, DNS pinning, timeout and response cap | Block unsafe IPs; pin validated DNS result; bound I/O | SSRF/crypto tests pass; request timeout tested; implementation captures at most 1024 response bytes and does not follow redirects | `test/security-and-crypto.test.ts`; `test/delivery-engine.test.ts` | PASS | DNS rebinding behavior is unit/structurally checked, not tested against a hostile DNS server |
| 2 | Retry and lease recovery | Retry selected failures; recover stale processing jobs | 500 retried then succeeded; 400 terminal; expired leased work recovered; attempt rows retained | `test/delivery-engine.test.ts`; boundary tests; load F | PASS | A worker crash after remote acceptance can cause at-least-once redelivery; receiver idempotency remains necessary |
| 3 | Dashboard explorers and metrics | Render API-backed operational views | Web production build passes; UI pages exist and use API client | `npm run web:build`; source routes | PARTIAL | Browser walkthrough could not be safely completed |
| 3 | Local receiver | Persist requests; verify signatures; simulate outcomes | Receiver suite passes; live local receiver accepted and verified signed delivery | `apps/receiver/test/receiver.test.ts` (6 tests); boundary test | PASS | JSON file store is for local/demo use |
| 4 | Manual retry and replay | Retry eligible failed job; replay creates new deliveries | Retry retained attempts; replay created separate records and preserved original history | `test/phase3-4.test.ts`; `test/integration-boundary.test.ts` | PASS | — |
| 4 | Health, metrics, heartbeat | Expose DB/API/worker operations state | Health exception behavior, metrics and persisted worker heartbeat tested; `/health/system` is scoped | `test/health.test.ts`; `test/phase3-4.test.ts` | PASS | Browser health view not exercised |
| 5 | Config, readiness, logs, CI, shutdown | Validate env, await DB, correlate logs and stop cleanly | Config tests pass; API/receiver omit headers from request logs; local process shutdown observed | `test/config.test.ts`; startup logs; `.github/workflows/ci.yml` | PASS | CI workflow was inspected, not run on GitHub |
| 6 | Rate limiting, concurrency, fairness | Defer work per destination and bound/fairly schedule workers | C deferred six then completed; A/B/D/F peak exactly 3; SQL round-robin claim test let small backlog progress | `test/integration-boundary.test.ts`; load A–D/F | PASS | Single-machine results only |
| 6 | Recovery and heartbeat accuracy | Recover stale jobs and persist worker state | Orphaned claims recovered; heartbeat and concurrency integration coverage passes | `test/delivery-engine.test.ts`; `test/phase3-4.test.ts`; load F | PASS | Browser heartbeat display not checked |
| 7 | Circuit state transitions and probe concurrency | Open after threshold, half-open probes, close/reopen, recover expired reservations | Four PostgreSQL circuit integration tests cover state transitions, concurrent probe caps, reservation expiry, restart, retries and rate limits | `test/circuit-breaker.test.ts` | PASS | No distributed multi-host chaos test |
| 8 | API key security and scopes | Hash-only persistence, timing-safe compare, one-time secret, scopes, revoke/use metadata | Auth tests exercised missing/malformed/unknown/valid/revoked, insufficient scope, two Fastify app instances sharing PostgreSQL, one-time secret, metadata and revocation. Token parsing regression fixed for base64url underscores | `test/api-keys.test.ts` | PASS | Separate OS-process auth test not run; key expiry/rotation automation and inbound API rate limiter are absent |
| 8 | Bootstrap and production config | Explicit non-production bootstrap; production requires pepper and disables bootstrap | Bootstrap can create one initial key only when explicitly enabled; second attempt returns 409; production config tests reject absent pepper or enabled bootstrap | `test/api-keys.test.ts`; `test/config.test.ts` | PASS | Bootstrap should only be enabled on trusted local development |
| 8 | SDK and developer API docs | SDK auth, idempotency, list/get, errors and timeout; local contract UI | Real HTTP SDK integration persisted/inspected event and duplicate; invalid credential and timeout tested; `/docs`, OpenAPI YAML and Swagger UI asset returned 200; YAML parsed as OpenAPI 3.1 with 17 paths | `test/api-keys.test.ts`; local HTTP checks; Python YAML parse | PASS | Browser rendering/Authorize interaction not checked |
| 8 | Dashboard credential management | Create, show once, list, revoke without persistent browser storage | Developer page stores credential in volatile module state, displays new secret once, lists metadata and confirms revoke | `npm run web:build`; source inspection | PARTIAL | Browser interaction not exercised |

## Integration workflows

| Workflow | Evidence | Result |
|---|---|---|
| A/G Successful delivery and HMAC | API accepted event; independent worker delivered to live local receiver; receiver stored request and reported valid signature; boundary test repeats with PostgreSQL | PASS |
| B Idempotency | Repeat `Idempotency-Key`; single event and delivery set | PASS |
| C Retry after 500 | Retry scheduled, second attempt succeeded, attempt history retained | PASS |
| D Permanent 400 | Marked failed; manual retry required to run again | PASS |
| E Manual retry | Existing delivery retried with original attempts preserved | PASS |
| F Event replay | New `isReplay` delivery; original history unchanged | PASS |
| H Rate limiting | 2/min integration test and 6/min load scenario deferred work, then completed | PASS |
| I Fair scheduling | SQL integration test plus 23:3 noisy/small load queue | PASS |
| J Worker interruption | Harness orphaned claimed rows under a dead worker ID, aged leases, then restarted worker; all 36 completed | PASS |
| K Circuit breaker | PostgreSQL tests cover closed/open/half-open/closed and reopening, concurrent probes, restart and no fake attempts | PASS |
| L Authorization | Real API middleware and SDK HTTP checks with allowed, denied, revoked and invalid keys | PASS |

## Quality gates

Evidence from final verification run:

- Root workspace typecheck: API, receiver, web and SDK passed.
- Root build: API, receiver, web and SDK exited 0. The initial and standalone web build emitted Webpack cache restore warnings after a concurrent Next dev/build cache collision; compilation, page generation and tracing completed successfully.
- Root `npm test`: API suite **51 passed**, receiver suite **6 passed**, **57 total, 0 failed, 0 skipped**.
- SDK behavior is exercised by API/PostgreSQL/HTTP integration tests.
- Prisma migration status reported “Database schema is up to date!” for development `relaybox` and isolated `relaybox_test`; no reset or schema replacement was used.
- Six load scenarios completed; all 12/23 submitted events accepted; all deliveries terminal; measured results are in [PERFORMANCE.md](PERFORMANCE.md).
- Live local HTTP checks returned 200 for dashboard `/developer`, API `/health`, `/docs`, and `/openapi.yaml`.
- Browser walkthrough was stopped because the computer-use environment could not confidently determine the current browser URL; no authenticated browser interaction was performed.
- `git diff --check` was run after final edits.

## Run locally

Follow [README.md](../README.md), then create the first key from the dashboard or through the explicitly enabled local bootstrap endpoint. The `.env.example` pepper is a placeholder. Keep `ALLOW_PRIVATE_DESTINATIONS=true` limited to local receiver demos. The full API reference is at `http://localhost:3000/docs`.

## Release verdict

**PASS WITH LIMITATIONS.** The core durable delivery workflow, scoped authentication, retry/recovery, circuit breaker and local integration scenarios have runtime/test evidence. Browser walkthrough completion, external CI execution, penetration testing, long-duration/large-volume load, key expiry, separate-process auth verification and inbound API throttling remain outside verified MVP scope.
