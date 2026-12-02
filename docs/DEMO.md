# RelayBox End-to-End Local Demonstration Guide

## Developer API onboarding

Set `DEV_BOOTSTRAP_API_KEY=true` in `.env` for a local-only first-key route. After applying migrations and starting the API, call:

```sh
curl -X POST http://localhost:3000/api-keys/bootstrap \
  -H 'Content-Type: application/json' \
  -d '{"name":"Local developer","scopes":["events:write","events:read","destinations:read","deliveries:read","operations:read","keys:read","keys:write","destinations:write","deliveries:write"]}'
```

Copy the returned `secret` immediately; it is never returned again. Set `RELAYBOX_API_KEY` in the calling application. This endpoint works only outside production, only when explicitly enabled, and only while no API key exists. Production requires `API_KEY_PEPPER` (32+ characters) and rejects the bootstrap flag. Then use the [TypeScript SDK](../packages/sdk/README.md), [`examples/send-event.sh`](../examples/send-event.sh), or [`examples/node-send-event.mjs`](../examples/node-send-event.mjs).

A new event returns 202 to mean persisted and queued, not delivered. Inspect event and delivery records using read-scoped credentials. Retries use exponential backoff for retryable failures; replay makes new delivery records. Verify receiver HMAC against raw request bytes as shown in `examples/receiver-verify.mjs`. Revoke keys with `DELETE /api-keys/{id}` using `keys:write`.

This guide walks through a complete local demonstration of RelayBox (API, Worker, PostgreSQL, Next.js Dashboard, and Local Webhook Receiver), including HMAC-SHA256 signature verification, failure simulation, automatic exponential backoff retries, manual retry, and event replay.

## 1. Prerequisites & Configuration

1. Ensure Docker Desktop is running.
2. Copy `.env.example` to `.env` if not already present.
3. For local delivery to `apps/receiver` (`127.0.0.1:4000`), set in `.env`:
   ```env
   ALLOW_PRIVATE_DESTINATIONS=true
   ```
   > **Security Note:** `ALLOW_PRIVATE_DESTINATIONS` is `false` by default so SSRF protection blocks loopback and private IP ranges. Enable it only for local development when testing against the local receiver.

## 2. Start Services

```powershell
# Start PostgreSQL 16 and apply migrations
npm run db:up
npm run prisma:migrate:deploy

# Terminal 1: Fastify API (http://localhost:3000)
npm run dev

# Terminal 2: Background Delivery Worker
npm run worker:dev

# Terminal 3: Local Webhook Receiver (http://localhost:4000)
npm run receiver:dev

# Terminal 4: Next.js Dashboard (http://localhost:3001)
npm run web:dev
```

## 3. Happy Path + Signature Verification

1. Open the RelayBox Dashboard at `http://localhost:3001` and go to **Developer & API keys**. Use **Create first local key** on a fresh database (`DEV_BOOTSTRAP_API_KEY=true`), then connect the dashboard with the returned key. The key is kept in memory and is cleared on refresh.
2. Navigate to **Destinations** -> **Add Destination**.
3. Click **Use Local Receiver URL** (`http://127.0.0.1:4000/webhook`), then **Create Destination**.
4. Copy the one-time `whsec_...` signing secret shown in the green banner.
5. Open the Local Receiver UI at `http://localhost:4000`, paste the `whsec_...` secret into **Destination Signing Secret**, ensure mode is **200 OK**, and click **Apply Config**.
6. In RelayBox, click **Send Test Event**, select `order.created`, and click **Submit Event**.
7. Observe `HTTP 202` acceptance, then watch the Delivery Worker process the job and the Local Receiver display the received webhook with **Signature Valid**.

## 4. Failure, Automatic Retry & Recovery

1. In the Local Receiver UI (`http://localhost:4000`), change **Response Simulation Mode** to **500 Internal Server Error** and click **Apply Config**.
2. Send another test event (`payment.succeeded`) from RelayBox.
3. Open **Deliveries** -> click the new delivery ID. Observe Attempt #1 failed with `HTTP 500` (`HTTP_5XX`) and the delivery is scheduled for retry (`PENDING` with `nextAttemptAt`).
4. Switch the Local Receiver back to **200 OK** and click **Apply Config**.
5. On the next retry attempt, observe the delivery transition to `SUCCEEDED` with 2 recorded `DeliveryAttempt` rows.

## 5. Manual Retry & Event Replay

- **Manual Retry**: Set receiver to **400 Bad Request** (permanent failure), send an event, wait for `FAILED` status, switch receiver back to **200 OK**, and click **Manual Retry** on the Delivery Detail page.
- **Event Replay**: Open any event in **Events** -> click **Replay Event** -> **Execute Replay** to create new `isReplay: true` deliveries without altering the original delivery history.
