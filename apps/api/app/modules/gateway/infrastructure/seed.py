from __future__ import annotations

import secrets
import uuid

from sqlalchemy.orm import Session

from app.core.config import settings
from app.modules.gateway.domain.crypto import encrypt_secret, hash_api_key, mask_secret
from app.modules.gateway.infrastructure.database import commit_and_rebind
from app.modules.gateway.infrastructure.models import (
    AlertConfig,
    ApiKey,
    Provider,
    ProviderKey,
    RedactionConfig,
    RedactionRule,
    RouteGroup,
    RouteGroupMember,
)

DEMO_API_KEY = "synapse_demo_local_dev_key_2026"

# Ported & adapted from yetone/magpie & RaykieLee/magpie-python-gateway
BUILTIN_RULES: list[dict[str, object]] = [
    {
        "name": "PEM Private Keys",
        "category": "secret",
        "pattern": r"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]+?-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----",
        "placeholder_prefix": "PRIVATE_KEY",
        "validator": "",
        "enabled": True,
        "description": "Masks RSA/EC/Ed25519/PGP PEM private key blocks.",
    },
    {
        "name": "API Keys & Cloud Tokens",
        "category": "secret",
        "pattern": (
            r"\b(?:"
            r"sk-(?:ant-|proj-|or-|svcacct-|admin-)?[A-Za-z0-9_-]{16,}"
            r"|[a-z]{2,4}_sk_[A-Za-z0-9_-]{20,}"
            r"|ark-[A-Za-z0-9][A-Za-z0-9_-]{15,}"
            r"|gh[pousr]_[A-Za-z0-9]{20,}"
            r"|github_pat_[A-Za-z0-9_]{40,}"
            r"|glpat-[A-Za-z0-9_-]{20,}"
            r"|AIza[0-9A-Za-z_-]{35}"
            r"|xox[abposr]-[0-9A-Za-z-]{10,}"
            r"|(?:sk|rk)_live_[0-9A-Za-z]{20,}"
            r"|(?:AKIA|ASIA)[0-9A-Z]{16}"
            r"|hf_[A-Za-z0-9]{30,}"
            r"|gsk_[A-Za-z0-9]{40,}"
            r"|xai-[A-Za-z0-9]{40,}"
            r"|npm_[A-Za-z0-9]{36}"
            r"|pypi-[A-Za-z0-9_-]{50,}"
            r"|dop_v1_[a-f0-9]{64}"
            r"|SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}"
            r"|cf(?:ut|at|k|oat)_[A-Za-z0-9_-]{40,}"
            r")\b"
        ),
        "placeholder_prefix": "API_KEY",
        "validator": "",
        "enabled": True,
        "description": "Matches OpenAI/Anthropic/Relay sk-, Volcengine ark-, GitHub/GitLab, AWS AKIA/ASIA, Google AIza, Slack, Stripe, HuggingFace, Cloudflare tokens.",
    },
    {
        "name": "JWT & Bearer Tokens",
        "category": "secret",
        "pattern": r"\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b",
        "placeholder_prefix": "TOKEN",
        "validator": "",
        "enabled": True,
        "description": "Masks JSON Web Tokens (header.payload.signature).",
    },
    {
        "name": "URL Embedded Passwords",
        "category": "secret",
        "pattern": r"[A-Za-z][A-Za-z0-9+.-]*://[^\s:@/?#\"'<>]*:([^\s@/?#\"'<>]{3,})@",
        "placeholder_prefix": "PASSWORD",
        "validator": "not_placeholder_var",
        "enabled": True,
        "description": "Masks only the password segment inside connection strings like postgres://user:pass@host or redis://:pass@host.",
    },
    {
        "name": "Config / Env Secrets",
        "category": "secret",
        "pattern": r"(?i)(?:^|[^A-Za-z0-9_.-])[A-Za-z0-9_.-]*(?:password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential)[A-Za-z0-9_.-]*(?:\\?[\"'])?[ \t]*[:=][ \t]*(?:\\?[\"'])?([A-Za-z0-9_\-./+=~!@#%^&*]{8,})",
        "placeholder_prefix": "SECRET",
        "validator": "secret_value",
        "enabled": True,
        "description": "Masks values assigned to password/secret/token/api_key fields in .env, YAML, JSON, and configs (preserves key name).",
    },
    {
        "name": "Authorization & Cookie Headers",
        "category": "secret",
        "pattern": r"(?im)^[ \t]*(?:authorization|cookie)[ \t]*:[ \t]*(\S[^\r\n]{7,})",
        "placeholder_prefix": "SECRET",
        "validator": "not_placeholder_var",
        "enabled": True,
        "description": "Masks opaque Bearer tokens and session cookies in HTTP headers.",
    },
    {
        "name": "CJK Passwords & Secrets",
        "category": "secret",
        "pattern": r"(?i)(?:密码|密碼|口令|PIN码|安全码|密钥|秘钥|私钥|令牌|授权码|パスワード|비밀번호)[ \t]*(?:[:：=][ \t]*|[为為是][ \t]*[:：]?[ \t]*)?(?:[\"'\u201c\u300c])?([A-Za-z0-9_\-./+=~!@#%^&*]{4,64})",
        "placeholder_prefix": "PASSWORD",
        "validator": "not_placeholder_var",
        "enabled": True,
        "description": "Masks values following Chinese/Japanese/Korean password or key labels.",
    },
    {
        "name": "Email Addresses",
        "category": "personal",
        "pattern": r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b",
        "placeholder_prefix": "EMAIL",
        "validator": "",
        "enabled": True,
        "description": "Masks email addresses with deterministic session-scoped placeholders.",
    },
    {
        "name": "Chinese ID Cards (18-digit)",
        "category": "personal",
        "pattern": r"(?<![0-9A-Za-z])[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?![0-9A-Za-z])",
        "placeholder_prefix": "ID_CARD",
        "validator": "chinese_id",
        "enabled": True,
        "description": "Masks 18-digit Chinese Resident ID numbers verified with GB 11643-1999 checksum.",
    },
    {
        "name": "Phone Numbers (CN / Intl)",
        "category": "personal",
        "pattern": r"(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)|\+\d{1,3}[- ]?\d{3}[- ]?\d{3,4}[- ]?\d{4}",
        "placeholder_prefix": "PHONE",
        "validator": "",
        "enabled": True,
        "description": "Masks Chinese mobile numbers and international phone numbers.",
    },
    {
        "name": "Bank / Credit Card Numbers",
        "category": "personal",
        "pattern": r"(?<!\d)[3-6]\d{3}(?:[ -]?\d{4}){2,3}(?:[ -]?\d{1,3})?(?!\d)",
        "placeholder_prefix": "BANK_CARD",
        "validator": "luhn",
        "enabled": True,
        "description": "Masks 13-19 digit bank/credit card numbers verified with Luhn checksum.",
    },
    {
        "name": "US Social Security Numbers (SSN)",
        "category": "personal",
        "pattern": r"(?<![0-9-])\d{3}-\d{2}-\d{4}(?![0-9-])",
        "placeholder_prefix": "SSN",
        "validator": "",
        "enabled": True,
        "description": "Masks US SSN format (123-45-6789).",
    },
    {
        "name": "Private IPv4 Addresses",
        "category": "network",
        "pattern": r"\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})\b",
        "placeholder_prefix": "INTERNAL_IP",
        "validator": "",
        "enabled": True,
        "description": "Masks RFC1918 private network IPv4 addresses.",
    },
    {
        "name": "MAC Addresses",
        "category": "network",
        "pattern": r"\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b",
        "placeholder_prefix": "MAC",
        "validator": "",
        "enabled": True,
        "description": "Masks hardware MAC addresses (aa:bb:cc:dd:ee:ff).",
    },
    {
        "name": "Crypto Wallet Addresses (ETH / BTC)",
        "category": "crypto",
        "pattern": r"\b(?:0x[0-9a-fA-F]{40}|bc1[a-z0-9]{25,62})\b",
        "placeholder_prefix": "WALLET",
        "validator": "",
        "enabled": False,
        "description": "Masks Ethereum (0x...) and Bitcoin Bech32 (bc1...) wallet addresses (opt-in).",
    },
]


def ensure_tenant_gateway_defaults(
    db: Session,
    tenant_id: uuid.UUID,
    *,
    seed_local_demo: bool = False,
) -> None:
    """Idempotently initialize per-tenant RedactionConfig, 15 builtin rules, AlertConfig, and optional local demo mocks."""
    changed = False

    # 1. Per-tenant RedactionConfig
    cfg = (
        db.query(RedactionConfig)
        .filter(RedactionConfig.tenant_id == tenant_id)
        .first()
    )
    if cfg is None:
        db.add(
            RedactionConfig(
                tenant_id=tenant_id,
                enabled=True,
                fail_closed=True,
                ttl_seconds=3600,
                hmac_salt=secrets.token_hex(32),
                semantic_pii_url="",
            )
        )
        changed = True

    # 2. Built-in 15 redaction rules
    existing_builtin = {
        r.name
        for r in db.query(RedactionRule)
        .filter(
            RedactionRule.tenant_id == tenant_id,
            RedactionRule.is_builtin.is_(True),
        )
        .all()
    }
    for spec in BUILTIN_RULES:
        if spec["name"] not in existing_builtin:
            db.add(
                RedactionRule(
                    tenant_id=tenant_id,
                    name=str(spec["name"]),
                    category=str(spec["category"]),
                    pattern=str(spec["pattern"]),
                    placeholder_prefix=str(spec["placeholder_prefix"]),
                    validator=str(spec.get("validator", "")),
                    enabled=bool(spec.get("enabled", True)),
                    is_builtin=True,
                    description=str(spec["description"]),
                )
            )
            changed = True

    # 3. Per-tenant AlertConfig (uses Synapse Platform MailAccount)
    alert_cfg = (
        db.query(AlertConfig).filter(AlertConfig.tenant_id == tenant_id).first()
    )
    if alert_cfg is None:
        db.add(
            AlertConfig(
                tenant_id=tenant_id,
                enabled=False,
                mail_account_id=None,
                to_emails=[],
                cooldown_minutes=15,
                alert_on_failover=True,
                alert_on_all_failed=True,
                alert_on_low_balance=True,
            )
        )
        changed = True

    if changed:
        commit_and_rebind(db, tenant_id)

    # 4. Local-only demo mock providers & route groups (never in production)
    if not seed_local_demo or settings.ENVIRONMENT != "local":
        return

    if db.query(Provider).filter(Provider.tenant_id == tenant_id).count() == 0:
        p_openai = Provider(
            tenant_id=tenant_id,
            name="Mock OpenAI (Primary)",
            slug="mock-openai",
            vendor="openai",
            protocol="mock",
            base_url="mock://openai.local/v1",
            api_key_encrypted=encrypt_secret("sk-mock-openai-primary-0001"),
            api_key_masked=mask_secret("sk-mock-openai-primary-0001"),
            low_balance_threshold=5.0,
            models=["gpt-6-luna", "gpt-4o-mini"],
            enabled=True,
            timeout_seconds=30.0,
            extra_config={"latency_ms": 40},
        )
        p_anthropic = Provider(
            tenant_id=tenant_id,
            name="Mock Anthropic (Backup)",
            slug="mock-anthropic",
            vendor="anthropic",
            protocol="mock",
            base_url="mock://anthropic.local/v1",
            api_key_encrypted=encrypt_secret("sk-ant-mock-backup-0002"),
            api_key_masked=mask_secret("sk-ant-mock-backup-0002"),
            low_balance_threshold=5.0,
            models=["claude-sonnet-5-5", "claude-haiku-4-5"],
            enabled=True,
            timeout_seconds=30.0,
            extra_config={"latency_ms": 50},
        )
        p_flaky = Provider(
            tenant_id=tenant_id,
            name="Mock Rate-Limited Relay (429)",
            slug="mock-flaky",
            vendor="deepseek",
            protocol="mock",
            base_url="mock://flaky.local/v1",
            api_key_encrypted=encrypt_secret("sk-mock-flaky-429-0003"),
            api_key_masked=mask_secret("sk-mock-flaky-429-0003"),
            low_balance_threshold=5.0,
            models=["deepseek-chat", "deepseek-v4-flash"],
            enabled=True,
            timeout_seconds=15.0,
            extra_config={"simulate_error": 429, "latency_ms": 20},
        )
        db.add_all([p_openai, p_anthropic, p_flaky])
        db.flush()

        for idx, (prov, raw_k, label) in enumerate(
            [
                (p_openai, "sk-mock-openai-primary-0001", "Primary Key"),
                (p_anthropic, "sk-ant-mock-backup-0002", "Backup Key"),
                (p_flaky, "sk-mock-flaky-429-0003", "Rate-Limited Key"),
            ]
        ):
            db.add(
                ProviderKey(
                    tenant_id=tenant_id,
                    provider_id=prov.id,
                    label=label,
                    api_key_encrypted=encrypt_secret(raw_k),
                    api_key_masked=mask_secret(raw_k),
                    enabled=True,
                    position=0,
                    weight=1,
                )
            )
            _ = idx

        g_default = RouteGroup(
            tenant_id=tenant_id,
            name="Default Chat",
            slug="default-chat",
            description="Primary mock OpenAI with Anthropic fallback.",
            strategy="priority",
            enabled=True,
        )
        g_failover = RouteGroup(
            tenant_id=tenant_id,
            name="Failover Demo (429 -> Backup)",
            slug="failover-demo",
            description="Starts with 429 rate-limited relay and automatically fails over to Mock OpenAI & Anthropic.",
            strategy="priority",
            enabled=True,
        )
        g_balanced = RouteGroup(
            tenant_id=tenant_id,
            name="Balanced Pool",
            slug="balanced-pool",
            description="Round-robin load balancing across OpenAI and Anthropic mocks.",
            strategy="round_robin",
            enabled=True,
        )
        db.add_all([g_default, g_failover, g_balanced])
        db.flush()

        db.add_all(
            [
                RouteGroupMember(
                    tenant_id=tenant_id,
                    group_id=g_default.id,
                    provider_id=p_openai.id,
                    model_id="gpt-6-luna",
                    weight=100,
                    position=0,
                    enabled=True,
                ),
                RouteGroupMember(
                    tenant_id=tenant_id,
                    group_id=g_default.id,
                    provider_id=p_anthropic.id,
                    model_id="claude-sonnet-5-5",
                    weight=100,
                    position=1,
                    enabled=True,
                ),
                RouteGroupMember(
                    tenant_id=tenant_id,
                    group_id=g_failover.id,
                    provider_id=p_flaky.id,
                    model_id="deepseek-chat",
                    weight=100,
                    position=0,
                    enabled=True,
                ),
                RouteGroupMember(
                    tenant_id=tenant_id,
                    group_id=g_failover.id,
                    provider_id=p_openai.id,
                    model_id="gpt-4o-mini",
                    weight=100,
                    position=1,
                    enabled=True,
                ),
                RouteGroupMember(
                    tenant_id=tenant_id,
                    group_id=g_failover.id,
                    provider_id=p_anthropic.id,
                    model_id="claude-haiku-4-5",
                    weight=100,
                    position=2,
                    enabled=True,
                ),
                RouteGroupMember(
                    tenant_id=tenant_id,
                    group_id=g_balanced.id,
                    provider_id=p_openai.id,
                    model_id="gpt-6-luna",
                    weight=50,
                    position=0,
                    enabled=True,
                ),
                RouteGroupMember(
                    tenant_id=tenant_id,
                    group_id=g_balanced.id,
                    provider_id=p_anthropic.id,
                    model_id="claude-sonnet-5-5",
                    weight=50,
                    position=1,
                    enabled=True,
                ),
            ]
        )
        commit_and_rebind(db, tenant_id)

    if db.query(ApiKey).filter(ApiKey.tenant_id == tenant_id).count() == 0:
        # Avoid key_hash collision across multiple local tenants
        demo_raw = DEMO_API_KEY
        demo_hash = hash_api_key(demo_raw)
        existing_any = None
        try:
            from app.modules.gateway.infrastructure.database import (
                resolve_api_key_tenant_id,
            )

            existing_any = resolve_api_key_tenant_id(demo_hash)
        except Exception:
            existing_any = None
        if existing_any is None:
            db.add(
                ApiKey(
                    tenant_id=tenant_id,
                    workspace_id=None,
                    name="Local Dev Demo Key",
                    key_prefix=demo_raw[:16],
                    key_hash=demo_hash,
                    enabled=True,
                    allowed_groups=[],
                    rate_limit_rpm=120,
                    semantic_pii_enabled=False,
                )
            )
            commit_and_rebind(db, tenant_id)
