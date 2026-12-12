"""Isolated gateway compatibility checks; no database or external model calls."""

import hashlib

import pytest

from app.modules.gateway.domain.crypto import (
    generate_api_key,
    hash_api_key,
    hmac_placeholder_token,
)
from app.modules.gateway.domain.redaction import (
    MAX_PLACEHOLDER_LEN,
    PLACEHOLDER_RE,
    RedactionEngine,
    RedactionScanCache,
    StreamUnredactor,
)
from app.modules.gateway.infrastructure.redis_store import GatewayRedisRuntimeState

SCOPE = "t:tenant-a:key:key-1:sess:session-1"
RULES = [
    {
        "name": "Email",
        "category": "personal",
        "placeholder_prefix": "EMAIL",
        "pattern": r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b",
    }
]


@pytest.fixture
def engine() -> RedactionEngine:
    return RedactionEngine(
        rules=RULES,
        hmac_salt="branding-unit-test-salt",
        vault=GatewayRedisRuntimeState(redis_url=""),
        scan_cache=RedactionScanCache(),
    )


def mixed_placeholders(engine: RedactionEngine) -> tuple[str, str]:
    redacted, _ = engine.redact_text("alice@example.com", SCOPE)
    legacy = redacted.replace("__SYNAPSE_", "__MP_", 1)
    engine.store.put(SCOPE, legacy, "legacy@example.com", 600)
    return f"New: {redacted}; old: {legacy}.", (
        "New: alice@example.com; old: legacy@example.com."
    )


def test_generated_key_uses_synapse_prefix_with_random_display_suffix() -> None:
    raw, prefix, key_hash = generate_api_key()
    assert raw.startswith("synapse_")
    assert len(raw) >= 40
    assert prefix == raw[:16]
    assert len(prefix) <= 24  # Existing key_prefix database column.
    assert key_hash == hash_api_key(raw)
    assert generate_api_key()[0] != raw


def test_legacy_key_hash_contract_is_unchanged() -> None:
    legacy = "mp_local_compatibility_test_key"
    assert hash_api_key(legacy) == hashlib.sha256(legacy.encode()).hexdigest()
    assert hash_api_key(legacy) != hash_api_key("synapse_local_compatibility_test_key")


def test_new_and_legacy_placeholders_restore_from_the_same_scoped_vault(
    engine: RedactionEngine,
) -> None:
    masked, original = mixed_placeholders(engine)
    assert "__SYNAPSE_EMAIL_" in masked
    assert "__MP_EMAIL_" in masked
    assert engine.unredact_text(masked, SCOPE) == original
    assert engine.redact_text(masked, SCOPE)[0] == masked


@pytest.mark.parametrize(
    "foreign_scope",
    [
        "t:tenant-b:key:key-1:sess:session-1",
        "t:tenant-a:key:key-2:sess:session-1",
        "t:tenant-a:key:key-1:sess:session-2",
    ],
)
def test_legacy_and_new_tokens_do_not_restore_outside_their_scope(
    engine: RedactionEngine, foreign_scope: str
) -> None:
    masked, _ = mixed_placeholders(engine)
    assert engine.unredact_text(masked, foreign_scope) == masked


@pytest.mark.parametrize("chunk_size", [1, 2, 3, 5, 8, 13, 64])
def test_mixed_tokens_restore_across_stream_chunks(
    engine: RedactionEngine, chunk_size: int
) -> None:
    masked, original = mixed_placeholders(engine)
    stream = StreamUnredactor(engine, SCOPE)
    pieces = [
        stream.feed(masked[pos : pos + chunk_size])
        for pos in range(0, len(masked), chunk_size)
    ]
    assert "".join(pieces) + stream.flush() == original
    assert stream.flush() == ""


def test_every_two_chunk_split_including_both_prefixes_restores(
    engine: RedactionEngine,
) -> None:
    masked, original = mixed_placeholders(engine)
    for split in range(len(masked) + 1):
        stream = StreamUnredactor(engine, SCOPE)
        assert (
            stream.feed(masked[:split]) + stream.feed(masked[split:]) + stream.flush()
            == original
        ), split


def test_unknown_and_incomplete_tokens_are_preserved(engine: RedactionEngine) -> None:
    text = "Unknown __MP_EMAIL_0123456789__; partial __SYNAPSE_EMAIL_"
    stream = StreamUnredactor(engine, SCOPE)
    output = "".join(stream.feed(char) for char in text) + stream.flush()
    assert output == text


@pytest.mark.parametrize("category", ["A" * 40, "A" * 100, "个人信息", "test-PII"])
def test_new_category_tokens_fit_the_stream_buffer_and_recognizer(
    category: str,
) -> None:
    token = hmac_placeholder_token("salt", SCOPE, category, "alice@example.com")
    assert PLACEHOLDER_RE.fullmatch(token)
    assert len(token) <= MAX_PLACEHOLDER_LEN
    assert token == hmac_placeholder_token("salt", SCOPE, category, "alice@example.com")
    assert token != hmac_placeholder_token(
        "salt", SCOPE + "-other", category, "alice@example.com"
    )


def test_response_content_and_tool_arguments_accept_both_formats(
    engine: RedactionEngine,
) -> None:
    masked, original = mixed_placeholders(engine)
    payload = {
        "choices": [
            {
                "message": {
                    "content": masked,
                    "tool_calls": [{"function": {"arguments": masked}}],
                }
            }
        ]
    }
    restored = engine.unredact_chat_response(payload, SCOPE)
    message = restored["choices"][0]["message"]
    assert message["content"] == original
    assert message["tool_calls"][0]["function"]["arguments"] == original
    assert payload["choices"][0]["message"]["content"] == masked
