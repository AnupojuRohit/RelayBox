# RelayBox API Reference

> Authentication is required except `GET /health` and `GET /health/db`. See [OpenAPI](openapi.yaml) and [developer integration guide](DEMO.md). Requests use `Authorization: Bearer <api-key>`. CORS is browser policy only and is not authentication. RelayBox currently does not implement inbound API rate limiting.

Base URL (local default): `http://localhost:3000`

All request and response bodies use `application/json`.

All mutating and read API responses include an `x-relaybox-request-id` response header. Send this header on follow-up requests to help correlate API and receiver logs.

## API key authentication and scopes

Send `Authorization: Bearer rb_live_<public-id>_<secret>` over HTTPS outside local development. Keys are shown only in their create response; RelayBox stores an HMAC-SHA256 digest using `API_KEY_PEPPER`. `GET /api-keys` returns public metadata only. Revocation is immediate for subsequent requests. The explicitly enabled, non-production `POST /api-keys/bootstrap` endpoint is available only while no keys exist.

| Scope | Allowed operations |
|---|---|
| `events:write` | `POST /events`, `POST /events/:id/replay` |
| `events:read` | `GET /events`, `GET /events/:id` |
| `destinations:read` | `GET /destinations`, `GET /destinations/:id` |
| `destinations:write` | Create/update/soft delete, test destination, reset circuit |
| `deliveries:read` | `GET /deliveries`, `GET /deliveries/:id` |
| `deliveries:write` | `POST /deliveries/:id/retry` |
| `operations:read` | `GET /metrics`, `GET /health/system` |
| `keys:read` | `GET /api-keys` |
| `keys:write` | Create and revoke API keys |

## Route matrix

The route list below is checked against Fastify registration. API documentation routes (/docs, /openapi.yaml, and /docs-assets/:asset) are also public. Domain operations require the scope shown.

| Method and path | Auth/scope | Request | Success response | Important errors |
|---|---|---|---|---|
| GET /health | Public | None | 200 liveness status | — |
| GET /health/db | Public | None | 200 connected; 503 disconnected | 503 |
| POST /api-keys/bootstrap | No key; non-production opt-in and empty key table | name, scopes | 201 metadata and one-time secret | 400 validation; 404 when route not registered; 409 if initialized |
| POST /api-keys | keys:write | name, scopes | 201 metadata and one-time secret | 400, 401, 403 |
| GET /api-keys | keys:read | None | 200 metadata only | 401, 403 |
| DELETE /api-keys/:id | keys:write | None | 200 revoked status | 401, 403, 404 |
| POST /events | events:write | type, object payload, optional body/header idempotency key | 202 new event; 200 duplicate with existing deliveries | 400 validation; 401, 403, 500 |
| GET /events | events:read | type/status/time/pagination filters | 200 paginated items and delivery summaries | 400, 401, 403 |
| GET /events/:id | events:read | Event ID | 200 event and associated deliveries | 401, 403, 404 |
| POST /events/:id/replay | events:write | Optional destinationIds | 202 new delivery rows | 400 ineligible targets; 401, 403, 404 |
| POST /destinations | destinations:write | name, URL, optional rate/circuit settings | 201 public destination plus one-time signing secret | 400 validation/SSRF; 401, 403 |
| GET /destinations | destinations:read | Active/search/pagination filters | 200 paginated public destinations | 400, 401, 403 |
| GET /destinations/:id | destinations:read | Destination ID | 200 public details, health, and circuit state | 401, 403, 404 |
| PATCH /destinations/:id | destinations:write | Any supported destination fields | 200 public destination | 400 validation/SSRF; 401, 403, 404 |
| DELETE /destinations/:id | destinations:write | Destination ID | 200 soft-delete result | 401, 403, 404 |
| POST /destinations/:id/test | destinations:write | Destination ID | 200 synthetic result; no records persisted | 401, 403, 404 |
| POST /destinations/:id/circuit/reset | destinations:write | Destination ID | 200 reset public destination | 401, 403, 404 |
| GET /deliveries | deliveries:read | Status/event/destination/type/error/date/pagination filters | 200 paginated deliveries | 400, 401, 403 |
| GET /deliveries/:id | deliveries:read | Delivery ID | 200 detail and ordered attempts | 401, 403, 404 |
| POST /deliveries/:id/retry | deliveries:write | Delivery ID | 202 eligible FAILED delivery requeued | 401, 403, 404, 409 |
| GET /metrics | operations:read | window: 1h, 24h, or 7d | 200 aggregate metrics | 400, 401, 403 |
| GET /health/system | operations:read | None | 200 API/database/worker status | 401, 403 |

Missing or invalid credentials return 401; valid keys missing the route scope return 403. Browser CORS policy does not authenticate callers. RelayBox has no inbound API rate limiter; destination-level rate limits are separate.

Interactive reference: [`http://localhost:3000/docs`](http://localhost:3000/docs). The underlying contract is [`openapi.yaml`](openapi.yaml). New events return 202 when persisted and queued, not when a consumer has received them. Duplicate idempotency keys return 200 with the original event and do not enqueue again. Exponential backoff applies to retryable transport, 408, 429 and 5xx failures; destination-level rate limiting postpones work without adding an HTTP attempt. Replay creates new delivery records.

## Error Format

Errors follow a consistent envelope:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [
      {
        "path": "url",
        "message": "Destination URL is required"
      }
    ]
  }
}
```

Common error codes: `VALIDATION_ERROR` (400), `UNSAFE_DESTINATION` (400), `NOT_FOUND` (404), `CONFLICT` (409), `INTERNAL_SERVER_ERROR` (500).

---

## Health Endpoints

### `GET /health`

Verifies application-level liveness without touching the database.

**Response `200 OK`**

```json
{
  "status": "ok",
  "service": "relaybox-api"
}
```

### `GET /health/db`

Executes `SELECT 1` against PostgreSQL.

**Response `200 OK`**

```json
{
  "status": "ok",
  "database": "connected"
}
```

**Response `503 Service Unavailable`**

```json
{
  "status": "error",
  "database": "disconnected",
  "message": "Database connectivity check failed"
}
```

---

## Destinations

### `POST /destinations`

Registers a new webhook destination and generates a signing secret (`whsec_...`).

> **Important:** The `secret` is returned **only** in the `201 Created` response. Store it securely; all subsequent `GET`/`PATCH` endpoints omit `secret`.

**Request Body**

```json
{
  "name": "Orders Service",
  "url": "https://example.com/webhooks/orders",
  "isActive": true,
  "rateLimitRequestsPerMinute": 60
}
```

**Response `201 Created`**

```json
{
  "id": "cm4abc123...",
  "name": "Orders Service",
  "url": "https://example.com/webhooks/orders",
  "isActive": true,
  "rateLimitRequestsPerMinute": 60,
  "rateLimitActive": true,
  "secret": "whsec_...",
  "createdAt": "2026-12-01T14:00:00.000Z",
  "updatedAt": "2026-12-01T14:00:00.000Z"
}
```

### `GET /destinations`

Lists non-deleted destinations with optional filtering and pagination.

Query parameters:
- `isActive`: `true` | `false` (optional)
- `limit`: `1..100` (default `50`)
- `offset`: `>= 0` (default `0`)

**Response `200 OK`**

```json
{
  "items": [
    {
      "id": "cm4abc123...",
      "name": "Orders Service",
      "url": "https://example.com/webhooks/orders",
      "isActive": true,
      "createdAt": "2026-12-01T14:00:00.000Z",
      "updatedAt": "2026-12-01T14:00:00.000Z"
    }
  ],
  "total": 1,
  "limit": 50,
  "offset": 0
}
```

### `GET /destinations/:id`

Retrieves a single non-deleted destination (without `secret`). Returns `404` if not found or deleted.

### `PATCH /destinations/:id`

Updates `name`, `url`, and/or `isActive`. At least one field must be provided.

**Request Body**

```json
{
  "isActive": false
}
```

**Response `200 OK`**: Updated destination object (without `secret`).

### `DELETE /destinations/:id`

Soft-deletes a destination (`deletedAt` set, `isActive` set to `false`) so historical `Delivery` and `DeliveryAttempt` records remain intact.

**Response `200 OK`**

```json
{
  "id": "cm4abc123...",
  "deleted": true,
  "deletedAt": "2026-12-01T14:05:00.000Z"
}
```

---

## Events

### `POST /events`

Ingests an event, persists it in PostgreSQL, and atomically creates `PENDING` delivery records for all active, non-deleted destinations.

Optional header: `Idempotency-Key: <unique-string>` (or `idempotencyKey` in body).

**Request Body**

```json
{
  "type": "order.created",
  "payload": {
    "orderId": "ord_123",
    "amountCents": 4900
  }
}
```

**Response `202 Accepted`** (new event)

```json
{
  "event": {
    "id": "cm4evt123...",
    "type": "order.created",
    "payload": { "orderId": "ord_123", "amountCents": 4900 },
    "idempotencyKey": null,
    "createdAt": "2026-12-01T14:01:00.000Z"
  },
  "deliveriesCreated": 1,
  "deliveries": [
    {
      "id": "cm4del123...",
      "destinationId": "cm4abc123...",
      "status": "PENDING",
      "attemptCount": 0,
      "maxAttempts": 5,
      "nextAttemptAt": "2026-12-01T14:01:00.000Z",
      "createdAt": "2026-12-01T14:01:00.000Z"
    }
  ],
  "deduplicated": false
}
```

If an identical `Idempotency-Key` is submitted again, RelayBox returns `200 OK` with `"deduplicated": true`, `"deliveriesCreated": 0`, and the original event/deliveries.

### `GET /events/:id`

Retrieves an event and its associated deliveries (without destination secrets).

---

## Deliveries

### `GET /deliveries`

Lists deliveries with pagination and filters:
- `status`: `PENDING` | `PROCESSING` | `SUCCEEDED` | `FAILED`
- `eventId`: filter by event ID
- `destinationId`: filter by destination ID
- `limit`: `1..100` (default `50`)
- `offset`: `>= 0` (default `0`)

### `GET /deliveries/:id`

Retrieves a delivery along with its event, destination metadata (no `secret`), and ordered `attempts` history.

- `POST /destinations/:id/test`: Sends a non-persisted synthetic `relaybox.test` webhook through RelayBox's SSRF and HMAC-SHA256 pipeline and returns `{ destinationId, persisted: false, ok, httpStatus, durationMs, errorCode, errorMessage, responseSnippet }`.
- `POST /destinations/:id/circuit/reset`: Administratively resets the destination's circuit breaker to `CLOSED` (`consecutiveFailures: 0`, `consecutiveSuccesses: 0`, `openUntil: null`) and returns the updated public destination object.
- `POST /destinations` & `PATCH /destinations/:id` also accept optional circuit breaker settings: `circuitFailureThreshold` (`1..100`), `circuitOpenDurationMs` (`1000..3600000`), `circuitHalfOpenMaxProbes` (`1..20`), `circuitSuccessThreshold` (`1..20`), and `rateLimitRequestsPerMinute` (`1..6000` or `null`). `GET /destinations/:id` includes `health` (`HEALTHY | DEGRADED | OPEN_CIRCUIT | RECOVERING | UNKNOWN`) and `circuit` status.

### `GET /events`

Lists events with pagination and filters: `type`, `eventId`, `status` (associated delivery status), `from`, `to`, `limit`, `offset`.

### `POST /events/:id/replay`

Creates new `PENDING` delivery records (`isReplay: true`) for an existing event without modifying original delivery history. Optional body: `{ "destinationIds": ["..."] }`. Returns `202 Accepted`.

### `POST /deliveries/:id/retry`

Manually retries a `FAILED` delivery while preserving its ID and all prior `DeliveryAttempt` rows. Returns `202 Accepted`, or `409 Conflict` if the delivery is `PENDING`, `PROCESSING`, `SUCCEEDED`, or its destination is inactive/deleted.

### `GET /metrics?window=1h|24h|7d`

Returns PostgreSQL-aggregated summary counts, delivery success rate, average HTTP latency, time-bucketed delivery volume, failure error-code breakdown, and recent failures.

### `GET /health/system`

Returns API liveness, PostgreSQL connectivity, and persisted `WorkerHeartbeat` status (`healthy`, `degraded`, `unavailable`).

---

## Consumer Webhook Verification

RelayBox sends HTTP `POST` requests with the following headers:
- `Content-Type: application/json`
- `X-RelayBox-Event-Id`: Event ID
- `X-RelayBox-Event-Type`: Event type
- `X-RelayBox-Delivery-Id`: Delivery ID
- `X-RelayBox-Attempt`: 1-based attempt number
- `X-RelayBox-Signature`: `t=<unix_seconds>,v1=<hmac_sha256_hex>`

Payload structure:

```json
{
  "id": "cm4del123...",
  "eventId": "cm4evt123...",
  "type": "order.created",
  "timestamp": "2026-12-01T14:01:00.123Z",
  "data": { "orderId": "ord_123", "amountCents": 4900 }
}
```

### Verifying `X-RelayBox-Signature` (Node.js)

1. Split the header on `,` to extract `t` (Unix timestamp in seconds) and `v1` (hex HMAC-SHA256).
2. Reject the request if `Math.abs(nowSeconds - Number(t)) > 300` (5-minute replay window).
3. Compute `HMAC-SHA256(secret, `${t}.${rawBody}`)` over the **raw** UTF-8 request body.
4. Compare the hex digest using `crypto.timingSafeEqual`.
