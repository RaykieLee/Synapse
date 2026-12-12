from __future__ import annotations

import copy
import hashlib
import json
import re
import threading
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any

import httpx

from app.modules.gateway.domain.crypto import hmac_placeholder_token
from app.modules.gateway.domain.errors import RedactionFailedError
from app.modules.gateway.domain.ports import RedactionVaultPort

PLACEHOLDER_RE = re.compile(r"__(?:SYNAPSE|MP)_[A-Z0-9_]+_[0-9a-f]{10}__")
PLACEHOLDER_PREFIXES = ("__SYNAPSE_", "__MP_")
MAX_PLACEHOLDER_LEN = 64

_CN_ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
_CN_ID_CHECK = "10X98765432"


def validate_chinese_id(val: str) -> bool:
    """Validate 18-digit Chinese resident ID card checksum (GB 11643-1999)."""
    if len(val) != 18 or not val[:17].isdigit():
        return False
    total = sum(int(val[i]) * _CN_ID_WEIGHTS[i] for i in range(17))
    return val[17].upper() == _CN_ID_CHECK[total % 11]


def validate_luhn(val: str) -> bool:
    """Validate bank/credit card number with Luhn algorithm (13-19 digits)."""
    digits = [int(ch) for ch in val if ch.isdigit()]
    if not (13 <= len(digits) <= 19):
        return False
    checksum = 0
    parity = len(digits) % 2
    for idx, d in enumerate(digits):
        if idx % 2 == parity:
            d *= 2
            if d > 9:
                d -= 9
        checksum += d
    return checksum % 10 == 0


def validate_not_placeholder_var(val: str) -> bool:
    """Reject template placeholders like ${PASS}, <password>, ****, xxxx."""
    if not val:
        return False
    if val[0] in "$%{<[*":
        return False
    if not val.strip("*xX."):
        return False
    return True


def validate_secret_value(val: str) -> bool:
    """Reject template vars and plain words without digits/length."""
    if not validate_not_placeholder_var(val):
        return False
    has_letter = any(c.isalpha() for c in val)
    has_digit = any(c.isdigit() for c in val)
    return (has_letter and has_digit) or (has_letter and len(val) >= 16)


VALIDATORS = {
    "chinese_id": validate_chinese_id,
    "luhn": validate_luhn,
    "not_placeholder_var": validate_not_placeholder_var,
    "secret_value": validate_secret_value,
}


@dataclass
class CompiledRule:
    name: str
    category: str
    placeholder_prefix: str
    regex: re.Pattern[str]
    validator_name: str = ""
    has_group1: bool = False


@dataclass(frozen=True)
class DetectedSpan:
    start: int
    end: int
    rule_name: str
    category: str
    placeholder_prefix: str
    layer: str = "tier1_regex"
    priority: int = 100


@dataclass
class RedactionMatch:
    rule_name: str
    category: str
    placeholder: str
    original_preview: str
    layer: str = "tier1_regex"


@dataclass
class RedactionResult:
    payload: Any
    count: int = 0
    cache_hits: int = 0
    cache_misses: int = 0
    semantic_used: bool = False
    matches: list[RedactionMatch] = field(default_factory=list)


class RedactionScanCache:
    """Thread-safe LRU cache of detected PII spans keyed by content SHA-256 + rules version."""

    def __init__(self, max_entries: int = 20000) -> None:
        self._lock = threading.Lock()
        self._max_entries = max_entries
        self._cache: OrderedDict[tuple[str, str, bool], list[DetectedSpan]] = (
            OrderedDict()
        )
        self.hits = 0
        self.misses = 0

    def get(
        self, text_hash: str, rules_version: str, semantic: bool
    ) -> list[DetectedSpan] | None:
        key = (text_hash, rules_version, semantic)
        with self._lock:
            spans = self._cache.get(key)
            if spans is None:
                self.misses += 1
                return None
            self._cache.move_to_end(key)
            self.hits += 1
            return spans

    def put(
        self,
        text_hash: str,
        rules_version: str,
        semantic: bool,
        spans: list[DetectedSpan],
    ) -> None:
        key = (text_hash, rules_version, semantic)
        with self._lock:
            self._cache[key] = spans
            self._cache.move_to_end(key)
            while len(self._cache) > self._max_entries:
                self._cache.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._cache.clear()
            self.hits = 0
            self.misses = 0

    def stats(self) -> dict[str, int]:
        with self._lock:
            return {
                "hits": self.hits,
                "misses": self.misses,
                "entries": len(self._cache),
            }


redaction_scan_cache = RedactionScanCache()


def _preview_secret(val: str) -> str:
    if len(val) <= 6:
        return "***"
    return f"{val[:2]}***{val[-2:]}"


def compute_rules_version(
    rules: list[dict[str, Any]], semantic_pii_url: str = ""
) -> str:
    """Compute a short deterministic fingerprint of active rules + Tier-2 endpoint."""
    h = hashlib.sha256()
    for r in sorted(
        rules, key=lambda x: (str(x.get("name", "")), str(x.get("pattern", "")))
    ):
        if not r.get("enabled", True):
            continue
        h.update(
            f"{r.get('name')}|{r.get('pattern')}|{r.get('placeholder_prefix')}|{r.get('validator', '')}\n".encode()
        )
    h.update(f"semantic_url:{semantic_pii_url}".encode())
    return h.hexdigest()[:12]


_TIER2_FALLBACK_PATTERNS: list[tuple[str, str, re.Pattern[str]]] = [
    (
        "Semantic Person Name (CJK/EN)",
        "PERSON",
        re.compile(
            r"(?:姓名|联系人|客户姓名|收件人|真实姓名|持卡人|户名)[ \t]*(?:[:：=为是][ \t]*)([\u4e00-\u9fa5]{2,4})"
            r"|(?i:\b(?:full\s*name|contact\s*name|recipient|patient\s*name)[ \t]*[:=][ \t]*)([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})"
        ),
    ),
    (
        "Semantic Physical Address",
        "ADDRESS",
        re.compile(
            r"(?:家庭住址|居住地址|收货地址|联系地址|住址|地址)[ \t]*(?:[:：=为是][ \t]*)([\u4e00-\u9fa5A-Za-z0-9#\-号楼单元室]{6,48})"
        ),
    ),
    (
        "Semantic Organization / Company",
        "ORG",
        re.compile(
            r"(?:所属公司|公司名称|工作单位|客户单位)[ \t]*(?:[:：=为是][ \t]*)([\u4e00-\u9fa5A-Za-z0-9()（）]{4,32}(?:有限公司|股份有限公司|集团|科技|银行))"
        ),
    ),
]


def _resolve_non_overlapping(spans: list[DetectedSpan]) -> list[DetectedSpan]:
    if not spans:
        return []
    ordered = sorted(
        spans,
        key=lambda s: (s.priority, s.start, -(s.end - s.start)),
    )
    chosen: list[DetectedSpan] = []
    for sp in ordered:
        if sp.end <= sp.start:
            continue
        if any(not (sp.end <= c.start or sp.start >= c.end) for c in chosen):
            continue
        chosen.append(sp)
    chosen.sort(key=lambda s: s.start)
    return chosen


class RedactionEngine:
    """Two-tier structure-aware redactor with content-hash caching and pluggable vault."""

    def __init__(
        self,
        rules: list[dict[str, Any]],
        hmac_salt: str,
        vault: RedactionVaultPort,
        ttl_seconds: int = 3600,
        fail_closed: bool = True,
        semantic_pii_url: str = "",
        scan_cache: RedactionScanCache | None = None,
    ) -> None:
        self.hmac_salt = hmac_salt
        self.ttl_seconds = ttl_seconds
        self.fail_closed = fail_closed
        self.semantic_pii_url = semantic_pii_url.strip()
        self.store = vault
        self.scan_cache = scan_cache or redaction_scan_cache
        self.rules_version = compute_rules_version(rules, self.semantic_pii_url)
        self.compiled_rules: list[CompiledRule] = []

        for r in rules:
            if not r.get("enabled", True):
                continue
            try:
                compiled = re.compile(r["pattern"])
                self.compiled_rules.append(
                    CompiledRule(
                        name=r["name"],
                        category=r["category"],
                        placeholder_prefix=r.get("placeholder_prefix")
                        or r["category"].upper(),
                        regex=compiled,
                        validator_name=r.get("validator") or "",
                        has_group1=compiled.groups >= 1,
                    )
                )
            except re.error as exc:
                if self.fail_closed:
                    raise RedactionFailedError(
                        f"Invalid redaction regex in rule '{r.get('name')}': {exc}"
                    ) from exc

    def _scan_tier1(self, text: str) -> list[DetectedSpan]:
        spans: list[DetectedSpan] = []
        for idx, rule in enumerate(self.compiled_rules):
            validator = (
                VALIDATORS.get(rule.validator_name) if rule.validator_name else None
            )
            try:
                for m in rule.regex.finditer(text):
                    if rule.has_group1 and m.group(1) is not None:
                        start, end = m.span(1)
                        val = m.group(1)
                    else:
                        start, end = m.span(0)
                        val = m.group(0)
                    if not val or PLACEHOLDER_RE.fullmatch(val):
                        continue
                    if validator and not validator(val):
                        continue
                    spans.append(
                        DetectedSpan(
                            start=start,
                            end=end,
                            rule_name=rule.name,
                            category=rule.category,
                            placeholder_prefix=rule.placeholder_prefix,
                            layer="tier1_regex",
                            priority=idx,
                        )
                    )
            except Exception as exc:
                if self.fail_closed:
                    raise RedactionFailedError(
                        f"Redaction execution error in rule '{rule.name}': {exc}"
                    ) from exc
        return spans

    def _scan_tier2_semantic(
        self, text: str, existing_spans: list[DetectedSpan]
    ) -> list[DetectedSpan]:
        chars = list(text)
        for sp in existing_spans:
            for i in range(sp.start, sp.end):
                chars[i] = " "
        residual = "".join(chars)
        if not residual.strip():
            return []

        found: list[DetectedSpan] = []
        if self.semantic_pii_url:
            try:
                with httpx.Client(timeout=0.08) as client:
                    resp = client.post(
                        self.semantic_pii_url, json={"texts": [residual]}
                    )
                    resp.raise_for_status()
                    data = resp.json()
                    items = data.get("spans") or (
                        data.get("results", [[]])[0] if data.get("results") else []
                    )
                    for item in items:
                        s_idx, e_idx = int(item["start"]), int(item["end"])
                        label = str(item.get("label", "PII")).upper()
                        if 0 <= s_idx < e_idx <= len(text):
                            found.append(
                                DetectedSpan(
                                    start=s_idx,
                                    end=e_idx,
                                    rule_name=f"Semantic NER ({label})",
                                    category="personal",
                                    placeholder_prefix=label,
                                    layer="tier2_semantic",
                                    priority=1000,
                                )
                            )
            except Exception as exc:
                if self.fail_closed:
                    raise RedactionFailedError(
                        f"Tier-2 semantic PII service error: {exc}"
                    ) from exc
            return found

        for rule_name, prefix, pattern in _TIER2_FALLBACK_PATTERNS:
            for m in pattern.finditer(residual):
                for grp_idx in range(1, (pattern.groups or 0) + 1):
                    if m.group(grp_idx) is not None:
                        s_idx, e_idx = m.span(grp_idx)
                        val = m.group(grp_idx)
                        if val and not PLACEHOLDER_RE.fullmatch(val):
                            found.append(
                                DetectedSpan(
                                    start=s_idx,
                                    end=e_idx,
                                    rule_name=rule_name,
                                    category="personal",
                                    placeholder_prefix=prefix,
                                    layer="tier2_semantic",
                                    priority=1000,
                                )
                            )
        return found

    def redact_text_with_meta(
        self,
        text: str,
        scope: str,
        use_semantic_pii: bool = False,
    ) -> tuple[str, list[RedactionMatch], bool]:
        if not text:
            return text, [], False

        text_hash = hashlib.sha256(text.encode("utf-8")).hexdigest()
        cached_spans = self.scan_cache.get(
            text_hash, self.rules_version, use_semantic_pii
        )
        cache_hit = cached_spans is not None

        if cached_spans is not None:
            spans = cached_spans
        else:
            existing_ph_spans = [
                DetectedSpan(
                    m.start(),
                    m.end(),
                    "__existing__",
                    "placeholder",
                    "PH",
                    "existing",
                    priority=-1,
                )
                for m in PLACEHOLDER_RE.finditer(text)
            ]
            tier1 = self._scan_tier1(text)
            tier1_clean = _resolve_non_overlapping(existing_ph_spans + tier1)
            tier1_only = [s for s in tier1_clean if s.layer != "existing"]

            if use_semantic_pii:
                tier2 = self._scan_tier2_semantic(text, tier1_clean)
                combined = _resolve_non_overlapping(tier1_clean + tier2)
                spans = [s for s in combined if s.layer != "existing"]
            else:
                spans = tier1_only

            self.scan_cache.put(text_hash, self.rules_version, use_semantic_pii, spans)

        if not spans:
            return text, [], cache_hit

        out_parts: list[str] = []
        matches: list[RedactionMatch] = []
        cursor = 0
        for sp in spans:
            out_parts.append(text[cursor : sp.start])
            original = text[sp.start : sp.end]
            placeholder = hmac_placeholder_token(
                self.hmac_salt,
                scope,
                sp.placeholder_prefix,
                original,
            )
            self.store.put(scope, placeholder, original, self.ttl_seconds)
            out_parts.append(placeholder)
            matches.append(
                RedactionMatch(
                    rule_name=sp.rule_name,
                    category=sp.category,
                    placeholder=placeholder,
                    original_preview=_preview_secret(original),
                    layer=sp.layer,
                )
            )
            cursor = sp.end
        out_parts.append(text[cursor:])
        return "".join(out_parts), matches, cache_hit

    def redact_text(
        self, text: str, scope: str, use_semantic_pii: bool = False
    ) -> tuple[str, list[RedactionMatch]]:
        redacted, matches, _ = self.redact_text_with_meta(
            text, scope, use_semantic_pii=use_semantic_pii
        )
        return redacted, matches

    def _redact_json_values(
        self,
        obj: Any,
        scope: str,
        use_semantic_pii: bool,
        matches: list[RedactionMatch],
        counters: dict[str, int],
    ) -> Any:
        if isinstance(obj, str):
            redacted, m, hit = self.redact_text_with_meta(
                obj, scope, use_semantic_pii=use_semantic_pii
            )
            matches.extend(m)
            counters["hits" if hit else "misses"] += 1
            return redacted
        if isinstance(obj, list):
            return [
                self._redact_json_values(
                    item, scope, use_semantic_pii, matches, counters
                )
                for item in obj
            ]
        if isinstance(obj, dict):
            return {
                k: self._redact_json_values(
                    v, scope, use_semantic_pii, matches, counters
                )
                for k, v in obj.items()
            }
        return obj

    def redact_chat_payload(
        self,
        payload: dict[str, Any],
        scope: str,
        use_semantic_pii: bool = False,
    ) -> RedactionResult:
        cloned = copy.deepcopy(payload)
        all_matches: list[RedactionMatch] = []
        counters = {"hits": 0, "misses": 0}

        messages = cloned.get("messages")
        if isinstance(messages, list):
            for msg in messages:
                if not isinstance(msg, dict):
                    continue
                content = msg.get("content")
                if isinstance(content, str):
                    msg["content"], m, hit = self.redact_text_with_meta(
                        content, scope, use_semantic_pii=use_semantic_pii
                    )
                    all_matches.extend(m)
                    counters["hits" if hit else "misses"] += 1
                elif isinstance(content, list):
                    for part in content:
                        if (
                            isinstance(part, dict)
                            and part.get("type") == "text"
                            and isinstance(part.get("text"), str)
                        ):
                            part["text"], m, hit = self.redact_text_with_meta(
                                part["text"], scope, use_semantic_pii=use_semantic_pii
                            )
                            all_matches.extend(m)
                            counters["hits" if hit else "misses"] += 1

                tool_calls = msg.get("tool_calls")
                if isinstance(tool_calls, list):
                    for tc in tool_calls:
                        fn = tc.get("function") if isinstance(tc, dict) else None
                        if isinstance(fn, dict) and isinstance(
                            fn.get("arguments"), str
                        ):
                            raw_args = fn["arguments"]
                            try:
                                parsed = json.loads(raw_args)
                                redacted_obj = self._redact_json_values(
                                    parsed, scope, use_semantic_pii, all_matches, counters
                                )
                                fn["arguments"] = json.dumps(
                                    redacted_obj, ensure_ascii=False
                                )
                            except json.JSONDecodeError:
                                fn["arguments"], m, hit = self.redact_text_with_meta(
                                    raw_args, scope, use_semantic_pii=use_semantic_pii
                                )
                                all_matches.extend(m)
                                counters["hits" if hit else "misses"] += 1

        return RedactionResult(
            payload=cloned,
            count=len(all_matches),
            cache_hits=counters["hits"],
            cache_misses=counters["misses"],
            semantic_used=use_semantic_pii,
            matches=all_matches,
        )

    def unredact_text(self, text: str, scope: str) -> str:
        if not text or not any(prefix in text for prefix in PLACEHOLDER_PREFIXES):
            return text

        def _restore(m: re.Match[str]) -> str:
            token = m.group(0)
            original = self.store.get(scope, token)
            return original if original is not None else token

        return PLACEHOLDER_RE.sub(_restore, text)

    def unredact_chat_response(
        self, response: dict[str, Any], scope: str
    ) -> dict[str, Any]:
        cloned = copy.deepcopy(response)
        choices = cloned.get("choices")
        if not isinstance(choices, list):
            return cloned

        for choice in choices:
            if not isinstance(choice, dict):
                continue
            msg = choice.get("message")
            if isinstance(msg, dict):
                if isinstance(msg.get("content"), str):
                    msg["content"] = self.unredact_text(msg["content"], scope)
                tool_calls = msg.get("tool_calls")
                if isinstance(tool_calls, list):
                    for tc in tool_calls:
                        fn = tc.get("function") if isinstance(tc, dict) else None
                        if isinstance(fn, dict) and isinstance(
                            fn.get("arguments"), str
                        ):
                            fn["arguments"] = self.unredact_text(
                                fn["arguments"], scope
                            )
        return cloned


class StreamUnredactor:
    """Progressive streaming unredactor handling placeholders split across SSE chunks."""

    def __init__(self, engine: RedactionEngine, scope: str) -> None:
        self.engine = engine
        self.scope = scope
        self._buffer = ""

    def feed(self, chunk: str) -> str:
        if not chunk:
            return ""
        text = self._buffer + chunk
        self._buffer = ""
        text = self.engine.unredact_text(text, self.scope)

        hold_idx = self._find_partial_prefix_start(text)
        if hold_idx is not None:
            self._buffer = text[hold_idx:]
            return text[:hold_idx]
        return text

    def flush(self) -> str:
        if not self._buffer:
            return ""
        out = self.engine.unredact_text(self._buffer, self.scope)
        self._buffer = ""
        return out

    @staticmethod
    def _find_partial_prefix_start(text: str) -> int | None:
        candidates: list[int] = []
        for prefix in PLACEHOLDER_PREFIXES:
            idx = text.rfind(prefix)
            if idx != -1:
                tail = text[idx:]
                if len(tail) <= MAX_PLACEHOLDER_LEN and not PLACEHOLDER_RE.search(tail):
                    candidates.append(idx)

            for prefix_len in range(len(prefix) - 1, 0, -1):
                if text.endswith(prefix[:prefix_len]):
                    candidates.append(len(text) - prefix_len)
                    break
        return min(candidates) if candidates else None
