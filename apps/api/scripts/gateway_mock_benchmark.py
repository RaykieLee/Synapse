"""HTTP load test for a disposable Synapse gateway with mock providers only."""

# ruff: noqa: T201 -- this command-line benchmark prints stage summaries.

import asyncio
import json
import os
import statistics
import time
import uuid
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

import httpx

BASE = os.getenv("BENCH_BASE_URL", "http://127.0.0.1:18010")
OUT = Path(os.environ["BENCH_RESULTS_PATH"])
TENANT = str(uuid.uuid4())
ADMIN_HEADERS = {
    "X-Gateway-Internal-Secret": os.environ["GATEWAY_INTERNAL_SECRET"],
    "X-Tenant-ID": TENANT,
}


def percentile(values, p):
    values = sorted(values)
    if not values:
        return None
    index = (len(values) - 1) * p / 100
    low, high = int(index), min(int(index) + 1, len(values) - 1)
    return round(values[low] + (values[high] - values[low]) * (index - low), 2)


async def required(client, method, path, **kwargs):
    response = await client.request(method, BASE + path, **kwargs)
    if response.status_code >= 400:
        raise RuntimeError(
            f"{method} {path}: HTTP {response.status_code} {response.text[:400]}"
        )
    return response


async def run_stage(
    client, token, concurrency, requests, stream=False, timeout_seconds=45
):
    sem = asyncio.Semaphore(concurrency)
    results = []

    async def one(i):
        async with sem:
            start = time.perf_counter()
            try:
                response = await client.post(
                    BASE + "/v1/chat/completions",
                    headers={
                        "Authorization": "Bearer " + token,
                        "X-Session-Id": f"bench-{concurrency}-{stream}-{i}-{uuid.uuid4().hex[:8]}",
                    },
                    json={
                        "model": "bench-route",
                        "stream": stream,
                        "messages": [
                            {
                                "role": "user",
                                "content": f"Please summarize ticket {i} for alice@example.com.",
                            }
                        ],
                    },
                    timeout=timeout_seconds,
                )
                valid = response.status_code == 200
                if valid and stream:
                    valid = "data: [DONE]" in response.text
                if valid and not stream:
                    valid = bool(response.json().get("choices"))
                results.append(
                    {
                        "status": response.status_code,
                        "valid": valid,
                        "latency_ms": (time.perf_counter() - start) * 1000,
                        "redactions": int(
                            response.headers.get("X-Gateway-Redactions", "0")
                        ),
                        "provider": response.headers.get("X-Gateway-Provider"),
                        "body": response.text[:160] if not valid else None,
                    }
                )
            except Exception as exc:
                results.append(
                    {
                        "status": "exception",
                        "valid": False,
                        "latency_ms": (time.perf_counter() - start) * 1000,
                        "body": str(exc)[:160],
                    }
                )

    start = time.perf_counter()
    await asyncio.gather(*(one(i) for i in range(requests)))
    elapsed = time.perf_counter() - start
    latencies = [r["latency_ms"] for r in results]
    counts = Counter(str(r["status"]) for r in results)
    failures = [r for r in results if not r["valid"]]
    return {
        "concurrency": concurrency,
        "requests": requests,
        "stream": stream,
        "elapsed_seconds": round(elapsed, 3),
        "throughput_rps": round(requests / elapsed, 2),
        "successes": requests - len(failures),
        "statuses": dict(counts),
        "latency_ms": {
            "mean": round(statistics.mean(latencies), 2),
            "p50": percentile(latencies, 50),
            "p95": percentile(latencies, 95),
            "p99": percentile(latencies, 99),
            "max": round(max(latencies), 2),
        },
        "redacted_responses": sum(r.get("redactions", 0) > 0 for r in results),
        "providers": dict(
            Counter(r.get("provider") for r in results if r.get("provider"))
        ),
        "failure_samples": failures[:5],
    }


async def main():
    async with httpx.AsyncClient(
        limits=httpx.Limits(max_connections=100, max_keepalive_connections=100),
        timeout=45,
        trust_env=False,
    ) as client:
        health = await required(client, "GET", "/health")
        invalid = await client.get(
            BASE + "/internal/admin/providers", headers={"X-Tenant-ID": TENANT}
        )
        assert invalid.status_code == 401, invalid.text

        primary = (
            await required(
                client,
                "POST",
                "/internal/admin/providers",
                headers=ADMIN_HEADERS,
                json={
                    "name": "Benchmark Mock Provider",
                    "slug": "bench-mock",
                    "vendor": "openai",
                    "protocol": "mock",
                    "base_url": "mock://benchmark.local/v1",
                    "api_key": "sk-bench-local-only",
                    "models": ["gpt-4o-mini"],
                    "extra_config": {
                        "latency_ms": int(os.getenv("BENCH_MOCK_LATENCY_MS", "20"))
                    },
                },
            )
        ).json()
        group = (
            await required(
                client,
                "POST",
                "/internal/admin/groups",
                headers=ADMIN_HEADERS,
                json={
                    "name": "Benchmark Route",
                    "slug": "bench-route",
                    "strategy": "priority",
                    "members": [
                        {
                            "provider_id": primary["id"],
                            "model_id": "gpt-4o-mini",
                            "position": 0,
                        }
                    ],
                },
            )
        ).json()
        key = (
            await required(
                client,
                "POST",
                "/internal/admin/keys",
                headers=ADMIN_HEADERS,
                json={
                    "name": "Benchmark Key",
                    "allowed_groups": [group["slug"]],
                    "rate_limit_rpm": 100000,
                },
            )
        ).json()
        token = key["raw_key"]
        models = await required(
            client, "GET", "/v1/models", headers={"Authorization": "Bearer " + token}
        )
        assert any(m["id"] == "bench-route" for m in models.json()["data"])

        warmup = await run_stage(client, token, 1, 5)
        if warmup["successes"] != 5:
            raise RuntimeError(f"Warmup failed: {warmup['failure_samples']}")

        stages = []
        stage_plan = () if os.getenv("BENCH_FAST") else ((1, 40), (5, 100), (10, 150))
        for concurrency, requests in stage_plan:
            stage = await run_stage(client, token, concurrency, requests)
            stages.append(stage)
            print(json.dumps(stage, ensure_ascii=False), flush=True)

        stream_stage = (
            None
            if os.getenv("BENCH_FAST")
            else await run_stage(client, token, 5, 30, stream=True)
        )
        if stream_stage:
            print(json.dumps(stream_stage, ensure_ascii=False), flush=True)

        usage = await required(
            client,
            "GET",
            "/internal/admin/usage/requests",
            headers=ADMIN_HEADERS,
            params={"page": 1, "page_size": 1},
        )
        result = {
            "timestamp_utc": datetime.now(UTC).isoformat(),
            "tenant_id": TENANT,
            "health": health.json(),
            "auth_rejection_status": invalid.status_code,
            "provider_protocol": "mock",
            "mock_latency_ms": int(os.getenv("BENCH_MOCK_LATENCY_MS", "20")),
            "warmup": warmup,
            "stages": stages,
            "stream_stage": stream_stage,
            "usage_total": usage.json().get("total"),
        }
        OUT.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
        print(f"Wrote {OUT}", flush=True)

        high_stage = await run_stage(client, token, 20, 100, timeout_seconds=4)
        print(json.dumps(high_stage, ensure_ascii=False), flush=True)
        result["high_stage"] = high_stage
        try:
            health_after = await client.get(BASE + "/health", timeout=2)
            result["health_after_high_stage"] = health_after.status_code
        except Exception as exc:
            result["health_after_high_stage"] = type(exc).__name__
        OUT.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
        print(f"Wrote {OUT}", flush=True)

        if (
            high_stage["successes"] == high_stage["requests"]
            and result["health_after_high_stage"] == 200
        ):
            higher_stage = await run_stage(client, token, 40, 40, timeout_seconds=4)
            print(json.dumps(higher_stage, ensure_ascii=False), flush=True)
            result["higher_stage"] = higher_stage
            try:
                health_after = await client.get(BASE + "/health", timeout=2)
                result["health_after_higher_stage"] = health_after.status_code
            except Exception as exc:
                result["health_after_higher_stage"] = type(exc).__name__
            OUT.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")

        if os.getenv("BENCH_STREAM_HIGH"):
            stream_high_stage = await run_stage(
                client, token, 20, 100, stream=True, timeout_seconds=4
            )
            print(json.dumps(stream_high_stage, ensure_ascii=False), flush=True)
            result["stream_high_stage"] = stream_high_stage
            try:
                health_after = await client.get(BASE + "/health", timeout=2)
                result["health_after_stream_high_stage"] = health_after.status_code
            except Exception as exc:
                result["health_after_stream_high_stage"] = type(exc).__name__
            OUT.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    asyncio.run(main())
