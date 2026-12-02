# Troubleshooting

## API connection failures
**Symptom:** SDK reports `NETWORK_ERROR` or dashboard cannot reach the API. **Cause:** API is stopped, wrong `baseUrl`, or port 3000 is unavailable. **Inspect:** open `GET /health` and check the API terminal. **Resolve:** start `npm run dev` and set `baseUrl`/`NEXT_PUBLIC_API_URL` correctly.

## Invalid or missing credentials
**Symptom:** HTTP 401 `UNAUTHORIZED`. **Cause:** missing/malformed bearer token, wrong key, or revoked key. **Inspect:** verify `Authorization: Bearer rb_live_...` and key metadata via an authorized key. **Resolve:** create a replacement with the local bootstrap or authorized `/api-keys` endpoint, update the app secret, then revoke the old key.

## Permission errors
**Symptom:** HTTP 403 `FORBIDDEN`. **Cause:** the credential lacks the operation's scope. **Inspect:** check `/api-keys` metadata. **Resolve:** issue a narrowly scoped key that includes the required scope.

## Invalid destination URL / SSRF rejection
**Symptom:** destination creation/update returns validation error or delivery reports `SSRF_BLOCKED`. **Cause:** non-HTTP scheme, embedded URL credentials, localhost/private/link-local address, or unsafe DNS result. **Inspect:** review destination URL and `ALLOW_PRIVATE_DESTINATIONS`. **Resolve:** use a public HTTP(S) receiver; for local demos only, explicitly enable private destinations and use the local receiver.

## Signature verification failure
**Symptom:** receiver reports invalid signature. **Cause:** wrong destination secret, altered body, incorrect timestamp, or signing the parsed JSON rather than raw bytes. **Inspect:** verify `X-RelayBox-Signature` format `t=<unix_seconds>,v1=<hex>` and receiver clock. **Resolve:** compute HMAC-SHA256 over `${t}.${rawBody}` and compare with a constant-time comparison; allow the documented five-minute timestamp window.

## HTTP 429 / rate-limit delays
**Symptom:** consumer responds 429, or a delivery is marked delayed by rate limit. **Cause:** consumer throttling or destination `rateLimitRequestsPerMinute` reached. **Inspect:** delivery attempts and destination rate-limit fields. **Resolve:** lower event burst, adjust destination limit, and allow scheduled retry. RelayBox itself currently has no inbound API rate limiter.

## HTTP 500 / delivery timeout
**Symptom:** attempt has `HTTP_5XX`, `TIMEOUT`, or `CONNECTION_ERROR`. **Cause:** receiver failure, slow response, or network problem. **Inspect:** delivery detail and ordered attempts. **Resolve:** restore receiver availability; RelayBox schedules exponential backoff retries for retryable failures.

## Retry scheduling
**Symptom:** delivery remains PENDING after failed attempt. **Cause:** retryable status and attempts remain. **Inspect:** `nextAttemptAt`, attempt count, and attempt error. **Resolve:** wait for scheduled retry or repair the receiver. Manual retry applies only to FAILED deliveries; replay creates new deliveries.

## Circuit breaker open
**Symptom:** destination has OPEN circuit and pending work does not run. **Cause:** consecutive transport/selected HTTP failures reached threshold. **Inspect:** destination circuit state and `openUntil`. **Resolve:** fix receiver, wait for half-open probes, or use the authorized circuit reset endpoint.

## Worker unavailable
**Symptom:** events persist but deliveries do not progress; system health shows unavailable. **Cause:** worker stopped or heartbeat stale. **Inspect:** `GET /health/system` (requires operations:read) and worker logs. **Resolve:** start `npm run worker:dev` and verify database connectivity.

## Database unavailable
**Symptom:** `/health/db` returns 503 or requests return generic 500. **Cause:** PostgreSQL is stopped, unreachable, or migrations are unapplied. **Inspect:** `GET /health/db`, `DATABASE_URL`, and PostgreSQL logs. **Resolve:** start `npm run db:up`, then `npm run prisma:migrate:deploy`.

## Idempotency conflict
**Symptom:** repeated `Idempotency-Key` returns the original event (200) rather than creating another. **Cause:** keys are globally unique and duplicates replay the original acceptance result without comparing payloads. **Inspect:** inspect returned event ID. **Resolve:** use a unique key per logical event; reuse the same key only for retrying the same submission.
