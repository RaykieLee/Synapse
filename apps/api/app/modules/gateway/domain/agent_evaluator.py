from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Literal

from app.modules.gateway.domain.context_analyzer import (
    effective_prompt_tokens,
    is_compacted,
)

DEFAULT_WINDOW = 200_000
BASELINE_PARTS = frozenset({"system", "tools", "skills", "memory"})

ScoreKey = Literal["cache", "lean", "pace", "reliable"]
TagTone = Literal["good", "warn", "info"]
GradeKey = Literal["excellent", "good", "fair", "needs_care"]


@dataclass(frozen=True)
class EvalRequestRecord:
    """ORM-free projection of a GatewayRequest for pure domain evaluation."""

    request_id: str
    created_at: datetime
    agent_name: str
    session_id: str
    model: str
    provider_slug: str | None
    status: str
    http_status: int
    error_message: str | None
    prompt_tokens: int
    cache_read_tokens: int
    cache_write_tokens: int
    context_window: int
    prompt_breakdown: dict[str, Any] | None


@dataclass(frozen=True)
class AgentScoreDimension:
    key: ScoreKey
    points: int
    most: int


@dataclass(frozen=True)
class AgentTag:
    key: str
    tone: TagTone
    value: float = 0.0


@dataclass(frozen=True)
class AgentEvaluation:
    agent: str
    requests: int
    sessions: int
    calls: int
    errors: int
    median_prompt: int
    p90_prompt: int
    baseline: int
    growth: int
    window: int
    cache_hit_rate: float | None
    peak_fill: float
    compacts: int
    mcp_tokens: int
    shares: dict[str, float]
    score: int
    grade: GradeKey
    scores: list[AgentScoreDimension]
    tags: list[AgentTag]
    models: list[str]
    latest_request_id: str | None
    latest_session_id: str | None
    latest_time: datetime | None


@dataclass(frozen=True)
class AgentEvalResult:
    agents: list[AgentEvaluation]
    session_compacts: dict[tuple[str, str], int]


def _clamp01(x: float) -> float:
    return max(0.0, min(1.0, x))


def _median(xs: list[int]) -> int:
    if not xs:
        return 0
    s = sorted(xs)
    return s[len(s) // 2]


def _quantile(xs: list[int], q: float) -> int:
    if not xs:
        return 0
    s = sorted(xs)
    idx = min(len(s) - 1, int(len(s) * q))
    return s[idx]


def _grade(score: int) -> GradeKey:
    if score >= 85:
        return "excellent"
    if score >= 70:
        return "good"
    if score >= 50:
        return "fair"
    return "needs_care"


def _append_tag(
    tags: list[AgentTag], key: str, tone: TagTone, value: float = 0.0
) -> None:
    tags.append(AgentTag(key=key, tone=tone, value=round(value, 4)))


def _breakdown_parts(bd: dict[str, Any] | None) -> list[dict[str, Any]]:
    if not isinstance(bd, dict):
        return []
    parts = bd.get("parts")
    if not isinstance(parts, list):
        return []
    return [p for p in parts if isinstance(p, dict)]


def _has_tools(bd: dict[str, Any] | None) -> bool:
    for p in _breakdown_parts(bd):
        if p.get("kind") == "tools" and int(p.get("tokens") or 0) > 0:
            return True
    return False


def _baseline_tokens(bd: dict[str, Any] | None) -> int:
    total = 0
    for p in _breakdown_parts(bd):
        if p.get("kind") in BASELINE_PARTS:
            total += max(0, int(p.get("tokens") or 0))
    return total


def _mcp_tokens(bd: dict[str, Any] | None) -> int:
    total = 0
    for p in _breakdown_parts(bd):
        if p.get("kind") != "tools":
            continue
        items = p.get("items")
        if not isinstance(items, list):
            continue
        for it in items:
            if not isinstance(it, dict):
                continue
            name = str(it.get("name") or "")
            if it.get("tag") == "mcp" or name.startswith("mcp__"):
                total += max(0, int(it.get("tokens") or 0))
    return total


def _is_failed(r: EvalRequestRecord) -> bool:
    return (
        r.status in ("failed", "blocked", "canceled")
        or r.http_status >= 400
        or bool(r.error_message)
    )


def _is_canceled(r: EvalRequestRecord) -> bool:
    return r.status == "canceled" or r.http_status == 499


@dataclass
class _SessionAcc:
    prev_tokens: int | None = None
    requests: int = 0
    compacts: int = 0
    fill: float = 0.0


@dataclass
class _AgentAcc:
    agent: str
    calls: int = 0
    errors: int = 0
    requests: int = 0
    compacts: int = 0
    window: int = 0
    prompts: list[int] = field(default_factory=list)
    bases: list[int] = field(default_factory=list)
    growths: list[int] = field(default_factory=list)
    mcps: list[int] = field(default_factory=list)
    cached_sum: int = 0
    counted_sum: int = 0
    parts: dict[str, int] = field(default_factory=lambda: defaultdict(int))
    models: dict[str, int] = field(default_factory=lambda: defaultdict(int))
    sessions: set[str] = field(default_factory=set)
    peak_fill: float = 0.0
    latest_request_id: str | None = None
    latest_session_id: str | None = None
    latest_time: datetime | None = None


def evaluate_agents(records: Sequence[EvalRequestRecord]) -> AgentEvalResult:
    """Aggregate gateway request records into Magpie-aligned per-agent scores and tags."""
    if not records:
        return AgentEvalResult(agents=[], session_compacts={})

    ordered = sorted(
        records,
        key=lambda r: r.created_at or datetime.min.replace(tzinfo=UTC),
    )

    # Identify sessions whose normal turns carry tool definitions so no-tool
    # side calls (title generation, classifiers) do not skew compaction/growth.
    tool_sessions: set[tuple[str, str]] = set()
    # Track which providers actually report cache metrics in this window so
    # providers that never report cache are treated as unknown rather than 0%.
    cache_reporting_providers: set[str] = set()
    for r in ordered:
        if r.provider_slug and (r.cache_read_tokens > 0 or r.cache_write_tokens > 0):
            cache_reporting_providers.add(r.provider_slug)
        if not _is_failed(r) and r.session_id and _has_tools(r.prompt_breakdown):
            tool_sessions.add((r.agent_name, r.session_id))

    agents: dict[str, _AgentAcc] = {}
    sess_map: dict[tuple[str, str], _SessionAcc] = {}

    for r in ordered:
        agent_key = (r.agent_name or "").strip()
        if not agent_key:
            continue
        if r.status == "pending":
            continue

        acc = agents.get(agent_key)
        if acc is None:
            acc = _AgentAcc(agent=agent_key)
            agents[agent_key] = acc

        acc.calls += 1
        if _is_failed(r):
            if not _is_canceled(r):
                acc.errors += 1
            continue

        bd = r.prompt_breakdown
        bd_tokens = int(bd.get("tokens") or 0) if isinstance(bd, dict) else 0
        eff_prompt = effective_prompt_tokens(
            r.prompt_tokens or bd_tokens, r.cache_read_tokens, r.cache_write_tokens
        )
        if eff_prompt <= 0:
            continue

        sk = (agent_key, r.session_id)
        if r.session_id and not _has_tools(bd) and sk in tool_sessions:
            continue

        known_window = r.context_window
        if known_window <= 0 and isinstance(bd, dict):
            known_window = int(bd.get("window") or 0)
        window = known_window if known_window > 0 else DEFAULT_WINDOW

        acc.requests += 1
        acc.prompts.append(eff_prompt)
        acc.bases.append(_baseline_tokens(bd))
        acc.mcps.append(_mcp_tokens(bd))
        for p in _breakdown_parts(bd):
            kind = str(p.get("kind") or "")
            toks = max(0, int(p.get("tokens") or 0))
            if kind and toks > 0:
                acc.parts[kind] += toks

        bd_counted = bool(bd.get("counted")) if isinstance(bd, dict) else False
        is_counted = r.prompt_tokens > 0 or bd_counted
        cache_known = (
            r.cache_read_tokens > 0
            or r.cache_write_tokens > 0
            or (
                r.provider_slug is not None
                and r.provider_slug in cache_reporting_providers
            )
        )
        if is_counted and cache_known:
            acc.counted_sum += eff_prompt
            acc.cached_sum += min(max(0, r.cache_read_tokens), eff_prompt)

        if r.model:
            acc.models[r.model] += 1
        if acc.latest_time is None or r.created_at >= acc.latest_time:
            acc.latest_time = r.created_at
            acc.latest_request_id = r.request_id
            acc.latest_session_id = r.session_id or "default"
        acc.window = max(acc.window, window)

        if r.session_id:
            acc.sessions.add(r.session_id)
            s = sess_map.get(sk)
            if s is None:
                s = _SessionAcc()
                sess_map[sk] = s
            if s.prev_tokens is not None:
                if is_compacted(s.prev_tokens, eff_prompt):
                    s.compacts += 1
                    acc.compacts += 1
                else:
                    delta = eff_prompt - s.prev_tokens
                    if delta > 0:
                        acc.growths.append(delta)
            s.prev_tokens = eff_prompt
            s.requests += 1
            if known_window > 0:
                fill = eff_prompt / float(known_window)
                if fill <= 1.1 and fill > s.fill:
                    s.fill = min(fill, 1.0)

    # Fold per-session peak fill (only multi-request sessions) into each agent
    session_compacts: dict[tuple[str, str], int] = {}
    for sk, s in sess_map.items():
        session_compacts[sk] = s.compacts
        acc = agents.get(sk[0])
        if acc is not None and s.requests > 1 and s.fill > acc.peak_fill:
            acc.peak_fill = s.fill

    out_agents: list[AgentEvaluation] = []
    for acc in agents.values():
        if acc.requests == 0:
            continue

        median_prompt = _median(acc.prompts)
        p90_prompt = _quantile(acc.prompts, 0.9)
        baseline = _median(acc.bases)
        growth = _median(acc.growths)
        mcp_tokens = _median(acc.mcps)
        counted = acc.counted_sum > 0
        cache_ratio = (acc.cached_sum / acc.counted_sum) if counted else 0.0

        parts_total = sum(acc.parts.values())
        shares = (
            {k: round(v / parts_total, 4) for k, v in acc.parts.items()}
            if parts_total > 0
            else {}
        )

        top_models = [
            m
            for m, _ in sorted(
                acc.models.items(), key=lambda kv: (-kv[1], kv[0])
            )[:3]
        ]

        # --- 100-point scoring formula (Magpie context.go:scoreAgent) ---
        w = float(max(acc.window, 1))
        s_cache = _clamp01(cache_ratio / 0.90) if counted else 0.5
        s_lean = _clamp01(1.0 - (baseline / w - 0.05) / 0.25)
        s_pace = _clamp01(1.0 - (growth / w - 0.01) / 0.05)
        err_rate = acc.errors / float(max(1, acc.calls))
        s_reliable = _clamp01(1.0 - err_rate / 0.20)

        scores = [
            AgentScoreDimension(key="cache", points=int(round(s_cache * 35)), most=35),
            AgentScoreDimension(key="lean", points=int(round(s_lean * 25)), most=25),
            AgentScoreDimension(key="pace", points=int(round(s_pace * 20)), most=20),
            AgentScoreDimension(
                key="reliable", points=int(round(s_reliable * 20)), most=20
            ),
        ]
        total_score = sum(s.points for s in scores)
        grade = _grade(total_score)

        # --- 13 diagnostic tags ---
        tags: list[AgentTag] = []

        if counted and cache_ratio >= 0.80:
            _append_tag(tags, "cache-friendly", "good", cache_ratio)
        elif counted and cache_ratio < 0.40 and acc.requests >= 5:
            _append_tag(tags, "cache-misses", "warn", cache_ratio)

        base_ratio = baseline / w
        if base_ratio <= 0.06:
            _append_tag(tags, "lean", "good", float(baseline))
        elif base_ratio >= 0.20:
            _append_tag(tags, "heavy-start", "warn", float(baseline))

        if mcp_tokens >= 5000 and mcp_tokens >= 0.30 * baseline:
            _append_tag(tags, "mcp-heavy", "info", float(mcp_tokens))
        if (s_res := shares.get("results", 0.0)) >= 0.30:
            _append_tag(tags, "tool-heavy", "info", s_res)
        if (s_files := shares.get("files", 0.0)) >= 0.25:
            _append_tag(tags, "file-reader", "info", s_files)
        if (s_mem := shares.get("memory", 0.0)) >= 0.10:
            _append_tag(tags, "memory-heavy", "info", s_mem)
        if (growth / w) >= 0.03:
            _append_tag(tags, "fills-fast", "warn", float(growth))
        if acc.peak_fill >= 0.85:
            _append_tag(tags, "near-full", "warn", acc.peak_fill)
        if acc.compacts > 0:
            _append_tag(tags, "compacts", "info", float(acc.compacts))

        if acc.calls >= 20 and err_rate < 0.01:
            _append_tag(tags, "steady", "good", err_rate)
        elif acc.calls >= 5 and err_rate >= 0.10:
            _append_tag(tags, "flaky", "warn", err_rate)

        out_agents.append(
            AgentEvaluation(
                agent=acc.agent,
                requests=acc.requests,
                sessions=len(acc.sessions),
                calls=acc.calls,
                errors=acc.errors,
                median_prompt=median_prompt,
                p90_prompt=p90_prompt,
                baseline=baseline,
                growth=growth,
                window=acc.window,
                cache_hit_rate=round(cache_ratio, 4) if counted else None,
                peak_fill=round(acc.peak_fill, 4),
                compacts=acc.compacts,
                mcp_tokens=mcp_tokens,
                shares=shares,
                score=total_score,
                grade=grade,
                scores=scores,
                tags=tags,
                models=top_models,
                latest_request_id=acc.latest_request_id,
                latest_session_id=acc.latest_session_id,
                latest_time=acc.latest_time,
            )
        )

    out_agents.sort(
        key=lambda a: (
            -a.requests,
            -(a.latest_time.timestamp() if a.latest_time else 0.0),
            a.agent,
        )
    )
    return AgentEvalResult(agents=out_agents, session_compacts=session_compacts)
