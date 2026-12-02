# RelayBox Security Notes

## Threat model

RelayBox is a single-workspace local-first MVP. It protects API operations using scoped application keys, prevents the delivery worker from reaching private network destinations by default, and signs outgoing webhook bodies. It is not an identity platform, a multi-tenant service, or a penetration-tested product.

## API credentials

Keys are 256-bit random values with a public lookup prefix. RelayBox stores only an HMAC-SHA256 digest keyed by `API_KEY_PEPPER`; production requires a configured pepper of at least 32 characters and rejects development bootstrap. A key secret appears only in its create response. List responses select metadata fields and never return the hash. Revocation is persisted in PostgreSQL and checked on every request. Scopes are enforced per business route. Health, OpenAPI, and interactive documentation routes are public. Request logging serializes method, URL and request ID, not headers.

The bootstrap endpoint requires `DEV_BOOTSTRAP_API_KEY=true`, is not registered in production, and succeeds only when the credential table is empty. Use it only on a trusted local interface. The `.env.example` pepper is a placeholder; replace it before production. Keep keys and peppers in an application secret store and never put them in source control or command output.

## Destination and delivery protections

Destination URLs accept HTTP(S) only and reject embedded URL credentials. SSRF checks block loopback, private, link-local, reserved ranges and unsafe hostnames unless `ALLOW_PRIVATE_DESTINATIONS=true`; DNS answers are checked and the chosen IP is pinned to the socket to reduce DNS rebinding exposure. Redirects are not followed. Local demos may enable private destinations only when the API and receiver are on a trusted machine/network.

Webhook signatures use `X-RelayBox-Signature: t=<unix-seconds>,v1=<hex>` over HMAC-SHA256 of `${t}.${rawBody}`. Receivers should verify a short timestamp window and use constant-time comparison. RelayBox bounds captured response snippets to 1024 bytes and applies a configured request timeout.

## Limitations

The MVP has no inbound API rate limiter, key expiry/rotation automation, per-key usage quotas, multi-tenant isolation, TLS termination, or formal penetration-test results. The development bootstrap and dashboard are intended for trusted local use. CORS restricts browser origins but is not authentication and does not prevent non-browser clients from calling the API.

Production environment validation also rejects `ALLOW_PRIVATE_DESTINATIONS=true`. Keep the override disabled in production; enabling it weakens the worker's destination boundary. API_KEY_PEPPER must be configured before production keys are issued, and changing it invalidates existing API keys.

Destination signing secrets are stored in PostgreSQL so workers can sign requests; application-level encryption at rest is not implemented. Treat database access and backups as sensitive. The local receiver management UI/API is unauthenticated and stores recent request headers and payloads in local JSON files; bind it to loopback and use synthetic data.
