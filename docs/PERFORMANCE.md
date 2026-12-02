# RelayBox Local Performance Report

**Measured:** 2026-12-02 (final isolated-worker run; results are regression evidence, not production capacity claims)

## Environment

- Windows 11, 13th Gen Intel Core i5-13420H, 15.65 GB RAM
- Node v24.22.3, npm 11.2.0 (the project targets Node 22; this run used Node 24)
- Docker 29.10.1, Docker Compose 5.8.1, PostgreSQL 16 Alpine, `max_connections=100`
- API and receiver on localhost; test destinations explicitly permitted private addresses
- One harness-owned worker (the separately launched worker was stopped for the final measurement), concurrency 3, batch 20, 100 ms poll, 1 s HTTP timeout, 1 s lease, 100 ms base retry; receiver delay 250 ms in B
- 12 events per scenario except D (20 noisy + 3 small); 3 destinations except C (1); submit concurrency 3; C uses 6 requests/minute; 70 s scenario deadline
- API key created for test scopes and excluded from output. A previously used walkthrough destination was soft-deleted. Only the harness worker ran during this measurement.

## Results

Latencies are milliseconds. Ingestion is the individual event submission time. Delivery latency is creation to terminal status (including retry and rate-limit waits). p95 is nearest-rank and emitted only for 10+ valid samples. No scenario had incomplete deliveries.

| Scenario | Accepted / deliveries | Succeeded / failed | Extra retry attempts | Rate-limit deferrals | Ingestion median / p95 | Delivery median / p95 | Peak worker concurrency | Wall time |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| A Normal | 12 / 36 | 36 / 0 | 1 | 0 | 111 / 273 | 953 / 1,454 | 3 | 2.741 s |
| B Slow receiver (250 ms) | 12 / 36 | 36 / 0 | 1 | 0 | 83 / 166 | 2,359 / 4,674 | 3 | 5.864 s |
| C Destination rate limit (6/min) | 12 / 12 | 12 / 0 | 0 | 6 | 71 / 190 | 609 / 60,581 | 3 | 61.066 s |
| D Noisy destination (23 vs 3) | 23 / 26 | 26 / 0 | 0 | 0 | 67 / 109 | 903 / 1,095 | 3 | 1.976 s |
| E Mixed 200/500/503/429/400 | 12 / 36 | 30 / 6 | 23 | 0 | 74 / 205 | 1,687 / 2,013 | 3 | 2.843 s |
| F Orphaned claims / lease recovery | 12 / 36 | 36 / 0 | 0 | 0 | 63 / 68 | 858 / 1,388 | 3 | 1.839 s |

All six accepted every submitted event. D delivered 23 records to the noisy destination and 3 to the smaller destination. F deliberately claimed rows under a crashed-worker ID, aged their leases, then started the worker; all 36 deliveries completed. C deferred six deliveries and resumed them after the one-minute destination window.

## Reproduction

Start PostgreSQL, apply migrations, start API and receiver, and set a local test key with `events:write` and `destinations:write` scopes in the environment. For loopback delivery set `ALLOW_PRIVATE_DESTINATIONS=true` only on the local API/worker. Then run:

```powershell
$env:RELAYBOX_API_KEY = '<local scoped key>'
npm run load-test -- --scenario all --events 12 --destinations 3 --concurrency 3 --worker-concurrency 3 --duration-ms 70000
```

The harness prints a JSON report and omits the API key. It starts its own worker; do not run a second worker during the measurement if interpreting its concurrency figure.

## Interpretation and limitations

These are single-machine loopback measurements with a local file-backed receiver, one run, small samples, and a warm database. They are useful for checking delivery state, backoff, fairness, deferral and lease recovery. They do not establish production throughput, tail latency, multi-host behavior, or performance under sustained load. PostgreSQL row locks serialize exact per-destination rate-limit reservations. Worker polling adds pickup delay. Scenario E depends on receiver mode timing, so its success/failure split can vary between runs; the logged result above is the observed run.
