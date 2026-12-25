from __future__ import annotations

import base64
import hashlib
import hmac
import re
import secrets
from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import settings


def _build_fernet_key(raw_key: str) -> bytes:
    cleaned = raw_key.strip().encode("utf-8")
    try:
        Fernet(cleaned)
        return cleaned
    except Exception:
        digest = hashlib.sha256(cleaned).digest()
        return base64.urlsafe_b64encode(digest)


@lru_cache(maxsize=1)
def get_gateway_fernet() -> Fernet:
    source = (settings.GATEWAY_MASTER_KEY or "").strip() or settings.SECRET_KEY
    return Fernet(_build_fernet_key(source))


def encrypt_secret(plaintext: str) -> str:
    if not plaintext:
        return ""
    return get_gateway_fernet().encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_secret(ciphertext: str) -> str:
    if not ciphertext:
        return ""
    try:
        return get_gateway_fernet().decrypt(ciphertext.encode("utf-8")).decode("utf-8")
    except InvalidToken:
        return ""


def mask_secret(plaintext: str) -> str:
    if not plaintext:
        return ""
    if len(plaintext) <= 6:
        return "***"
    if len(plaintext) <= 10:
        return f"{plaintext[:2]}***{plaintext[-2:]}"
    return f"{plaintext[:4]}***{plaintext[-4:]}"


def generate_api_key() -> tuple[str, str, str]:
    """Return (raw_key, prefix, sha256_hash)."""
    token = secrets.token_urlsafe(24)
    raw_key = f"synapse_{token}"
    prefix = raw_key[:16]
    key_hash = hash_api_key(raw_key)
    return raw_key, prefix, key_hash


def hash_api_key(raw_key: str) -> str:
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def hmac_placeholder_token(
    salt: str,
    scope: str,
    category: str,
    original_value: str,
) -> str:
    """Generate a deterministic, tenant/session-scoped non-guessable placeholder."""
    key = hashlib.sha256(f"{salt}:{scope}".encode()).digest()
    digest = hmac.new(
        key,
        f"{category}:{original_value}".encode(),
        hashlib.sha256,
    ).hexdigest()[:10]
    safe_cat = re.sub(r"[^A-Z0-9_]", "", category.upper())[:40] or "PII"
    return f"__SYNAPSE_{safe_cat}_{digest}__"
