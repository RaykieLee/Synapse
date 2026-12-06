# Model Gateway connection-pool pressure verification

Date: 2026-12-07. Branch: `feat/fast-vben-on-synapse-ui`.

## Change and contract

The gateway tenant session now binds PostgreSQL `app.tenant_id` when a transaction starts. `commit_and_rebind` commits without immediately checking out another connection, so redaction and upstream waits do not retain an idle database transaction. The OpenAI non-stream route runs its synchronous database work in a worker thread, while the upstream coroutine remains on the ASGI event loop. The stream finalizer also writes audit data in a worker thread. API-key and provider-key usage counters use atomic SQL updates to avoid lost increments under concurrency.

The external `/v1/chat/completions` and SSE contracts are unchanged. The RLS binding still uses `SET LOCAL` semantics and is repeated for each transaction. API-key authorization is checked on each request; the non-stream path checks the key again before routing. No database schema migration is needed.

## Isolated verification

Used PostgreSQL 17 and Redis 8 in disposable containers, a non-superuser/non-`BYPASSRLS` runtime role with grants on the gateway schema, and the standalone gateway with one Uvicorn worker. The HTTP benchmark script is `apps/api/scripts/gateway_mock_benchmark.py`. Every request uses a distinct session ID and a prompt containing an email address. The provider uses the built-in `mock` protocol; no real model or vendor network was used. Client timeout for saturation stages was four seconds.

| Scenario | Before | After | After p95 | After throughput |
| --- | --- | --- | ---: | ---: |
| 20 concurrent, 100 non-stream, 20 ms mock | 33/100; 67 client timeouts | 100/100 | 267 ms | 106.0 requests/s |
| 40 concurrent, 40 non-stream, 20 ms mock | Not measured | 40/40 | 346 ms | 112.0 requests/s |
| 20 concurrent, 100 SSE, 20 ms mock | Not measured | 100/100 | 551 ms | 45.6 requests/s |
| 20 concurrent, 100 non-stream, 500 ms mock | Not measured | 100/100 | 1,266 ms | 20.1 requests/s |
| 40 concurrent, 40 non-stream, 500 ms mock | Not measured | 40/40 | 1,930 ms | 20.5 requests/s |

The before result is from the earlier benchmark of commit `ac29e6afd539f8bb1aa864e6f0fd9fc826b33ced` in the same local setup. The after 20 ms rows are the final-code run. The 500 ms rows are a separate final-code run. A repeat slow-upstream run sampled `pg_stat_activity` 35 times during load: at most three connections were observed `idle in transaction` at any sample, compared with 15 persistently in the original failure. All 35 concurrent `/health` probes returned HTTP 200, with maximum observed response time 7 ms. Each saturation stage's post-load health check also returned 200.

For the final-code 20 ms batch, the test tenant had 245 successful request audit rows, zero pending rows, and API-key `total_requests=245` (five warmup + 100 + 40 + 100). The runtime DB role had `rolsuper=false` and `rolbypassrls=false`. Gateway tests passed 4/4 against this runtime role, covering transaction-lazy RLS rebinding and pool release, cross-tenant visibility, failover, redaction, SSE, and usage records. Ruff checks and formatting checks passed for modified gateway files and the benchmark script.

## Limits and remaining acceptance

The benchmark is local, single-worker, and uses simulated upstream timing. It verifies that the original pool-exhaustion failure no longer occurs at the tested loads; it does not prove a universal throughput ceiling or production capacity. Long-running soak, real provider HTTP behavior, multi-worker contention, SSE disconnect cleanup, and the embedded control-plane route still need separate acceptance. The stream preparation path still performs synchronous database reads on the ASGI loop, although it releases its transaction before waiting for the first upstream chunk; a fully asynchronous database layer remains a future improvement if production profiling shows event-loop stalls there.

Reproduce with an isolated migrated gateway database and Redis instance, then run `BENCH_FAST=1 BENCH_STREAM_HIGH=1 BENCH_RESULTS_PATH=<path> GATEWAY_INTERNAL_SECRET=<local-secret> apps/api/.venv/bin/python apps/api/scripts/gateway_mock_benchmark.py` from the repository root. Set `BENCH_MOCK_LATENCY_MS=500` to exercise slow upstream waits. The script creates temporary tenant-scoped mock configuration; run it only against a disposable environment.
