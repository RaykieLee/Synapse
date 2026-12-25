from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta

from app.modules.gateway.application.schemas import (
    AgentEvaluationOut,
    AgentScoreDimensionOut,
    AgentTagOut,
    UsageContextOut,
)
from app.modules.gateway.domain.agent_evaluator import (
    EvalRequestRecord,
    evaluate_agents,
)
from app.modules.gateway.domain.context_analyzer import (
    analyze_prompt_context,
    effective_prompt_tokens,
    is_compacted,
)


def _ts(offset_sec: int = 0) -> datetime:
    return datetime(2026, 12, 16, 12, 0, 0, tzinfo=UTC) + timedelta(seconds=offset_sec)


def _breakdown(
    *,
    system: int = 0,
    tools: int = 0,
    mcp_tools: int = 0,
    skills: int = 0,
    memory: int = 0,
    files: int = 0,
    results: int = 0,
    chat: int = 0,
    window: int = 1_000_000,
    counted: bool = True,
) -> dict:
    parts = []
    if system > 0:
        parts.append({"kind": "system", "tokens": system, "items": [{"name": "System prompt", "tokens": system, "n": 1}]})
    if tools > 0 or mcp_tools > 0:
        items = []
        if tools > 0:
            items.append({"name": "bash", "tag": "", "tokens": tools, "n": 1})
        if mcp_tools > 0:
            items.append({"name": "filesystem", "tag": "mcp", "tokens": mcp_tools, "n": 4})
        parts.append({"kind": "tools", "tokens": tools + mcp_tools, "items": items})
    if skills > 0:
        parts.append({"kind": "skills", "tokens": skills, "items": [{"name": "Loaded skills", "tag": "skills", "tokens": skills, "n": 1}]})
    if memory > 0:
        parts.append({"kind": "memory", "tokens": memory, "items": [{"name": "AGENTS.md", "tag": "memory", "tokens": memory, "n": 1}]})
    if files > 0:
        parts.append({"kind": "files", "tokens": files, "items": [{"name": "app.py", "tag": "read", "tokens": files, "n": 1}]})
    if results > 0:
        parts.append({"kind": "results", "tokens": results, "items": [{"name": "bash", "tag": "result", "tokens": results, "n": 1}]})
    if chat > 0:
        parts.append({"kind": "chat", "tokens": chat, "items": [{"name": "User #1", "tag": "turn", "tokens": chat, "n": 1}]})
    total = system + tools + mcp_tools + skills + memory + files + results + chat
    return {"tokens": total, "window": window, "counted": counted, "turns": 1, "parts": parts}


def test_context_analyzer_mcp_aggregation_and_tool_call_file_attribution() -> None:
    payload = {
        "model": "gpt-5",
        "tools": [
            {"type": "function", "function": {"name": "mcp__github__list_issues", "description": "List issues"}},
            {"type": "function", "function": {"name": "mcp__github__get_pr", "description": "Get PR"}},
            {"type": "function", "function": {"name": "read_file", "description": "Read a file"}},
            {"type": "function", "function": {"name": "exec_command", "description": "Run shell command"}},
        ],
        "messages": [
            {"role": "system", "content": "You are a coding assistant."},
            {"role": "user", "content": "Inspect main.py and run tests."},
            {
                "role": "assistant",
                "content": "",
                "tool_calls": [
                    {
                        "id": "call_read_1",
                        "type": "function",
                        "function": {"name": "read_file", "arguments": json.dumps({"file_path": "src/main.py"})},
                    },
                    {
                        "id": "call_cat_1",
                        "type": "function",
                        "function": {
                            "name": "exec_command",
                            "arguments": json.dumps({"cmd": 'bash -lc "cd repo && sed -n 1,80p README.md"'}),
                        },
                    },
                    {
                        "id": "call_pytest_1",
                        "type": "function",
                        "function": {"name": "exec_command", "arguments": json.dumps({"cmd": "pytest -q"})},
                    },
                ],
            },
            {"role": "tool", "tool_call_id": "call_read_1", "content": "print('hello')\n" * 40},
            {"role": "tool", "tool_call_id": "call_cat_1", "content": "# Readme\n" * 30},
            {"role": "tool", "tool_call_id": "call_pytest_1", "content": "5 passed in 0.2s\n" * 20},
        ],
    }

    bd = analyze_prompt_context(payload, "gpt-5", actual_prompt_tokens=None)
    assert bd["counted"] is False
    parts_by_kind = {p["kind"]: p for p in bd["parts"]}

    # MCP tools aggregated under server name "github" with tag="mcp" and n=2
    tool_items = {it["name"]: it for it in parts_by_kind["tools"]["items"]}
    assert "github" in tool_items
    assert tool_items["github"]["tag"] == "mcp"
    assert tool_items["github"]["n"] == 2

    # read_file and sed -n attributed to "files" (tags: read / shell), pytest attributed to "results"
    file_items = {it["name"]: it for it in parts_by_kind["files"]["items"]}
    assert file_items["src/main.py"]["tag"] == "read"
    assert file_items["README.md"]["tag"] == "shell"
    result_items = {it["name"]: it for it in parts_by_kind["results"]["items"]}
    assert "exec_command" in result_items
    assert result_items["exec_command"]["tag"] == "result"


def test_context_analyzer_detects_upstream_injection() -> None:
    payload = {
        "model": "gpt-5",
        "messages": [{"role": "user", "content": "Hello world"}],
    }
    # Estimated tokens ~3; actual 5000 >= 2x and diff >= 1024 -> upstream part split out
    bd = analyze_prompt_context(payload, "gpt-5", actual_prompt_tokens=5000)
    assert bd["counted"] is True
    assert bd["tokens"] == 5000
    parts_by_kind = {p["kind"]: p for p in bd["parts"]}
    assert "upstream" in parts_by_kind
    assert parts_by_kind["upstream"]["tokens"] > 4900
    assert parts_by_kind["chat"]["tokens"] < 20


def test_effective_prompt_tokens_and_compaction_thresholds() -> None:
    # OpenAI/DeepSeek inclusive shape (prompt_tokens already includes cache_read)
    assert effective_prompt_tokens(100_000, 95_000, 0) == 100_000
    # Anthropic additive shape (prompt_tokens < cache_read)
    assert effective_prompt_tokens(5_000, 95_000, 2_000) == 97_000

    assert is_compacted(20_000, 11_999) is True
    assert is_compacted(20_000, 12_000) is False
    assert is_compacted(19_999, 5_000) is False


def test_agent_evaluator_scores_high_and_matches_scoring_formula() -> None:
    records: list[EvalRequestRecord] = []
    # 20 succeeded requests across 1 session + 0 errors -> steady, cache-friendly, lean, tool-heavy, compacts
    prompt_seq = [
        24_000, 25_000, 26_000, 27_000, 28_000,
        29_000, 30_000, 31_000, 32_000, 33_000,
        15_000,  # compaction (< 60% of 33K)
        16_000, 17_000, 18_000, 19_000, 20_000,
        21_000, 22_000, 23_000, 24_000,
    ]
    for i, p in enumerate(prompt_seq):
        bd = _breakdown(
            system=4_000,
            tools=6_000,
            skills=1_000,
            results=int(p * 0.45),
            chat=max(1_000, p - 11_000 - int(p * 0.45)),
            window=1_050_000,
        )
        records.append(
            EvalRequestRecord(
                request_id=f"req-{i}",
                created_at=_ts(i * 10),
                agent_name="Codex",
                session_id="sess-1",
                model="deepseek-v4.1-flash",
                provider_slug="deepseek",
                status="succeeded",
                http_status=200,
                error_message=None,
                prompt_tokens=p,
                cache_read_tokens=int(p * 0.96),
                cache_write_tokens=0,
                context_window=1_050_000,
                prompt_breakdown=bd,
            )
        )
    # Add a canceled request: must NOT count as error
    records.append(
        EvalRequestRecord(
            request_id="req-cancel",
            created_at=_ts(999),
            agent_name="Codex",
            session_id="sess-1",
            model="deepseek-v4.1-flash",
            provider_slug="deepseek",
            status="canceled",
            http_status=499,
            error_message="client canceled",
            prompt_tokens=0,
            cache_read_tokens=0,
            cache_write_tokens=0,
            context_window=1_050_000,
            prompt_breakdown=None,
        )
    )

    res = evaluate_agents(records)
    assert len(res.agents) == 1
    a = res.agents[0]
    assert a.agent == "Codex"
    assert a.requests == 20
    assert a.calls == 21
    assert a.errors == 0
    assert a.compacts == 1
    assert res.session_compacts[("Codex", "sess-1")] == 1
    assert a.score == 100
    assert a.grade == "excellent"
    assert {s.key: (s.points, s.most) for s in a.scores} == {
        "cache": (35, 35),
        "lean": (25, 25),
        "pace": (20, 20),
        "reliable": (20, 20),
    }
    tag_keys = {t.key for t in a.tags}
    assert {"cache-friendly", "lean", "tool-heavy", "compacts", "steady"}.issubset(tag_keys)


def test_agent_evaluator_tool_session_filters_no_tool_side_calls() -> None:
    # A no-tool classifier call (10K) between two 100K tool turns must NOT trigger compaction
    records = [
        EvalRequestRecord(
            request_id="r1",
            created_at=_ts(0),
            agent_name="Claude",
            session_id="s1",
            model="claude-sonnet-5",
            provider_slug="anthropic",
            status="succeeded",
            http_status=200,
            error_message=None,
            prompt_tokens=100_000,
            cache_read_tokens=90_000,
            cache_write_tokens=0,
            context_window=1_000_000,
            prompt_breakdown=_breakdown(system=5_000, tools=10_000, chat=85_000),
        ),
        EvalRequestRecord(
            request_id="r2-side",
            created_at=_ts(5),
            agent_name="Claude",
            session_id="s1",
            model="claude-sonnet-5",
            provider_slug="anthropic",
            status="succeeded",
            http_status=200,
            error_message=None,
            prompt_tokens=10_000,
            cache_read_tokens=0,
            cache_write_tokens=0,
            context_window=1_000_000,
            prompt_breakdown=_breakdown(system=2_000, tools=0, chat=8_000),
        ),
        EvalRequestRecord(
            request_id="r3",
            created_at=_ts(10),
            agent_name="Claude",
            session_id="s1",
            model="claude-sonnet-5",
            provider_slug="anthropic",
            status="succeeded",
            http_status=200,
            error_message=None,
            prompt_tokens=105_000,
            cache_read_tokens=95_000,
            cache_write_tokens=0,
            context_window=1_000_000,
            prompt_breakdown=_breakdown(system=5_000, tools=10_000, chat=90_000),
        ),
    ]
    res = evaluate_agents(records)
    a = res.agents[0]
    assert a.requests == 2
    assert a.compacts == 0
    assert a.growth == 5_000


def test_agent_evaluator_warn_tags_unknown_cache_and_per_model_peak_fill() -> None:
    # Session 1 on 1M model, Session 2 on 200K model reaching 180K (90% -> near-full)
    # Provider reports no cache -> cache score defaults to 18/35 and no cache tags
    records = []
    # 5 succeeded heavy-start + mcp-heavy + file-reader + memory-heavy + fills-fast
    for i, (sess, win, p) in enumerate(
        [
            ("s-big", 1_000_000, 220_000),
            ("s-big", 1_000_000, 260_000),
            ("s-small", 200_000, 120_000),
            ("s-small", 200_000, 180_000),  # 90% of 200K -> near-full
            ("s-small", 200_000, 185_000),
        ]
    ):
        bd = _breakdown(
            system=30_000,
            mcp_tools=100_000,
            memory=100_000,
            files=100_000,
            chat=10_000,
            window=win,
        )
        records.append(
            EvalRequestRecord(
                request_id=f"ok-{i}",
                created_at=_ts(i * 10),
                agent_name="HeavyAgent",
                session_id=sess,
                model="model-a" if win == 1_000_000 else "model-b",
                provider_slug="no-cache-provider",
                status="succeeded",
                http_status=200,
                error_message=None,
                prompt_tokens=p,
                cache_read_tokens=0,
                cache_write_tokens=0,
                context_window=win,
                prompt_breakdown=bd,
            )
        )
    # 2 failed requests -> err_rate = 2/7 = 28.6% -> reliable=0, flaky tag
    for j in range(2):
        records.append(
            EvalRequestRecord(
                request_id=f"err-{j}",
                created_at=_ts(100 + j),
                agent_name="HeavyAgent",
                session_id="s-small",
                model="model-b",
                provider_slug="no-cache-provider",
                status="failed",
                http_status=502,
                error_message="upstream 502",
                prompt_tokens=0,
                cache_read_tokens=0,
                cache_write_tokens=0,
                context_window=200_000,
                prompt_breakdown=None,
            )
        )

    res = evaluate_agents(records)
    a = res.agents[0]
    scores_map = {s.key: s.points for s in a.scores}
    assert scores_map["cache"] == 18  # neutral 0.5 * 35 rounded
    assert scores_map["reliable"] == 0
    assert a.cache_hit_rate is None
    assert a.window == 1_000_000
    assert a.peak_fill >= 0.90

    tag_keys = {t.key for t in a.tags}
    assert "cache-friendly" not in tag_keys
    assert "cache-misses" not in tag_keys
    assert {
        "heavy-start",
        "mcp-heavy",
        "file-reader",
        "memory-heavy",
        "fills-fast",
        "near-full",
        "flaky",
    }.issubset(tag_keys)

    # Verify Pydantic UsageContextOut serialization round-trip
    out = UsageContextOut(
        period="7d",
        total_sessions=2,
        healthy_sessions=1,
        filling_sessions=0,
        near_full_sessions=1,
        avg_fill_ratio=0.5,
        overall_cache_hit_rate=None,
        agents=[
            AgentEvaluationOut(
                agent=a.agent,
                requests=a.requests,
                sessions=a.sessions,
                calls=a.calls,
                errors=a.errors,
                median_prompt=a.median_prompt,
                p90_prompt=a.p90_prompt,
                baseline=a.baseline,
                growth=a.growth,
                window=a.window,
                cache_hit_rate=a.cache_hit_rate,
                peak_fill=a.peak_fill,
                compacts=a.compacts,
                mcp_tokens=a.mcp_tokens,
                shares=a.shares,
                score=a.score,
                grade=a.grade,
                scores=[
                    AgentScoreDimensionOut(key=s.key, points=s.points, most=s.most)
                    for s in a.scores
                ],
                tags=[
                    AgentTagOut(key=t.key, tone=t.tone, value=t.value) for t in a.tags
                ],
                models=a.models,
                latest_request_id=a.latest_request_id,
                latest_session_id=a.latest_session_id,
                latest_time=a.latest_time,
            )
        ],
        sessions=[],
    )
    dumped = out.model_dump(mode="json")
    assert dumped["agents"][0]["agent"] == "HeavyAgent"
    assert dumped["agents"][0]["score"] == a.score


def test_agent_evaluator_cache_misses_tag() -> None:
    records = [
        EvalRequestRecord(
            request_id=f"cm-{i}",
            created_at=_ts(i * 10),
            agent_name="MissAgent",
            session_id="s-miss",
            model="gpt-5",
            provider_slug="openai",
            status="succeeded",
            http_status=200,
            error_message=None,
            prompt_tokens=50_000,
            cache_read_tokens=5_000,  # 10% < 40%
            cache_write_tokens=45_000,
            context_window=400_000,
            prompt_breakdown=_breakdown(system=5_000, tools=5_000, chat=40_000, window=400_000),
        )
        for i in range(5)
    ]
    res = evaluate_agents(records)
    a = res.agents[0]
    assert a.cache_hit_rate == 0.1
    assert any(t.key == "cache-misses" and t.tone == "warn" for t in a.tags)
