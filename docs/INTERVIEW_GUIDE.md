# RelayBox Interview Guide

This guide ties common backend and full-stack interview questions to the current implementation. It describes a portfolio-scale local-first system, not production capacity or a multi-tenant service.

## Why PostgreSQL instead of a message broker?

PostgreSQL already stores events, deliveries, attempts, destination controls, API keys, and worker heartbeats. A transaction can accept an event and create all of its delivery rows atomically. Row locks and SKIP LOCKED let multiple worker processes coordinate without a second service.

The tradeoff is polling and additional database load. At higher throughput or with more advanced queue semantics, a dedicated broker could make sense, but RelayBox does not currently use one.

## Why separate event ingestion from delivery?

The API validates and commits work, then returns 202. It does not hold the caller's request open while every destination is contacted. A separate worker handles network latency, retries, timeouts, and attempt history. This keeps the responsibilities and failure behavior distinct.

The acknowledgement means the event and its initial delivery rows are persisted. It does not mean the destination has received the webhook.

## How are duplicate events prevented?

Clients can send an idempotency key in the request body or the Idempotency-Key header. The database has a unique constraint on Event.idempotencyKey. The API first checks for an existing record, then also handles a concurrent unique-constraint race by fetching the existing event and deliveries.

The repeated request returns the existing result and does not create more deliveries. Reusing a key with different content returns the original record, so clients should use one stable key per logical event.

## How do multiple workers avoid the same delivery?

The worker atomically claims due rows using a CTE and SELECT FOR UPDATE SKIP LOCKED, updating the selected rows to PROCESSING with lock time and worker ID. A competing worker skips locked rows. The worker also limits active delivery operations to its configured concurrency.

This prevents simultaneous claims while the row lock is held. It does not make remote HTTP effects exactly-once.

## What happens when a worker crashes?

PROCESSING deliveries have a lease. On a later polling cycle, the worker finds rows whose lock time is older than the lease timeout. It returns them to PENDING if attempts remain or marks them FAILED if exhausted.

If the remote endpoint accepted a request before the worker crashed but the worker did not save the response, the lease recovery may send that delivery again. That is why consumers need idempotency based on the event or delivery identifier.

## What happens on HTTP 500?

The worker records a DeliveryAttempt and returns the delivery to PENDING with a future nextAttemptAt if attempts remain. The backoff doubles from its configured base delay and is capped at one hour. When attempts are exhausted, the delivery becomes FAILED and keeps its attempt history.

The default maximum is five on the Delivery database field. DELIVERY_MAX_ATTEMPTS currently passes environment validation but is not consumed during delivery creation; do not describe it as an effective setting.

## How does the circuit breaker help?

Each destination has CLOSED, OPEN, or HALF_OPEN state in PostgreSQL. Connection, DNS, timeout, HTTP 408, and HTTP 5xx failures count toward opening the circuit. When OPEN, due work is deferred until the open interval expires. HALF_OPEN allows only a configured number of probes and closes after the configured success threshold.

HTTP 429, ordinary client errors, redirects, and local validation failures do not count as evidence that the remote server is unavailable. Circuit settings are per destination.

## How does rate limiting work?

Each destination may have a request-per-minute cap. The worker reserves a slot atomically in PostgreSQL before sending. When the cap is reached, the delivery stays pending and is assigned its next eligible time; no HTTP attempt is recorded for that delay.

## How is webhook authenticity verified?

For each outbound request, RelayBox signs the Unix timestamp, a period, and the exact raw JSON request body with HMAC-SHA256 and the destination's signing secret. The receiver parses the timestamp/signature header, rejects timestamps outside a five-minute window, and compares equal-length digests with timingSafeEqual.

Consumers must verify the raw request bytes before parsing or reserializing JSON. HMAC proves possession of the shared secret and body integrity; it does not encrypt the payload.

## How are API requests authenticated?

The client sends a bearer API key. RelayBox uses the public prefix for lookup and validates an HMAC-SHA256 digest keyed by API_KEY_PEPPER. It then checks the key's scopes for the route. Invalid or revoked credentials receive 401; valid credentials without the needed scope receive 403.

Raw API key material is returned only from a creation response. Production requires an explicit pepper of at least 32 characters and rejects development bootstrap.

## How is SSRF mitigated?

Destination syntax checks accept HTTP(S), reject embedded credentials and unsafe hostnames, and outbound delivery resolves DNS before connecting. All resolved addresses are checked against blocked private/reserved ranges. The outbound socket is pinned to a validated address to narrow DNS rebinding time-of-check/time-of-use exposure. Redirects are not followed.

Private/loopback destinations are disabled by default and can be enabled for a trusted local receiver only in development. Production configuration rejects that override. This reduces risk but is not a claim of universal SSRF immunity.

## What if PostgreSQL is unavailable?

The API cannot persist the event and delivery rows, so it must return an error rather than acknowledge work that was not durably accepted. The database readiness endpoint reports failure, and the API/worker startup paths wait for database readiness. Recovery depends on restoring PostgreSQL; no separate broker or local durable fallback exists.

## Why use a modular monolith?

The domain modules share one codebase, schema, and transaction boundary. Running the API and worker as separate processes isolates request handling from delivery I/O without adding distributed service boundaries that this project does not need.

The tradeoff is that the worker and API share a deployable codebase and database. The project does not implement tenant isolation, distributed tracing infrastructure, or independent service deployment.

## Known gaps to discuss honestly

- DELIVERY_MAX_ATTEMPTS is validated and documented in the example, but currently unused by delivery creation.
- There is no inbound API rate limiter, per-key quota, automated key expiry/rotation, or production TLS termination.
- Destination signing secrets are stored in PostgreSQL so the worker can sign requests; application-layer encryption at rest is not implemented.
- The local receiver's management endpoints are unauthenticated and its files can contain request headers and payloads.
- Testing and local load measurements do not establish production capacity, availability, or security certification.

These are potential engineering follow-ups, not implemented features.
