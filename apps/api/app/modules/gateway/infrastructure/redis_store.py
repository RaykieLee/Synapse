from __future__ import annotations

import logging
import threading
import time
from collections import deque
from typing import Any

from redis import Redis
from redis.exceptions import RedisError

from app.core.config import settings
from app.modules.gateway.domain.crypto import decrypt_secret, encrypt_secret

logger = logging.getLogger(__name__)


class GatewayRedisRuntimeState:
    """
    Redis 8 backed runtime state (sliding-window RPM, cooldowns, sink-on-429,
    round-robin counters, alert dedup cooldown, and encrypted redaction TTL vault)
    with automatic thread-safe in-memory fallback when Redis is unavailable.
    """

    def __init__(
        self,
        redis_url: str | None = None,
        *,
        default_cooldown_seconds: float = 20.0,
        max_vault_entries: int = 20000,
    ) -> None:
        self._redis_url = redis_url if redis_url is not None else settings.REDIS_URL
        self._client: Redis | None = None
        self._client_checked = False
        self._default_cooldown = default_cooldown_seconds
        self._max_vault_entries = max_vault_entries
        self._lock = threading.Lock()

        # In-memory fallbacks
        self._rpm_hits: dict[str, deque[float]] = {}
        self._cooldown_until: dict[tuple[str, str, str], float] = {}
        self._sunk: dict[str, list[str]] = {}
        self._rr_counters: dict[str, int] = {}
        self._alert_last_sent: dict[str, float] = {}
        self._vault_data: dict[str, dict[str, tuple[str, float]]] = {}

    def _get_redis(self) -> Redis | None:
        if not self._redis_url:
            return None
        if not self._client_checked:
            self._client_checked = True
            try:
                client = Redis.from_url(
                    self._redis_url,
                    decode_responses=True,
                    socket_connect_timeout=1.0,
                    socket_timeout=1.0,
                )
                client.ping()
                self._client = client
            except Exception as exc:
                logger.warning(
                    "Gateway Redis unavailable (%s); falling back to in-memory runtime state.",
                    exc,
                )
                self._client = None
        return self._client

    # --- Sliding-Window RPM Rate Limiter ---

    def check_and_record_rpm(self, key_id: str, limit_rpm: int) -> bool:
        now = time.time()
        cutoff = now - 60.0
        r = self._get_redis()
        if r is not None:
            rkey = f"synapse:gw:rpm:{key_id}"
            try:
                pipe = r.pipeline()
                pipe.zremrangebyscore(rkey, "-inf", cutoff)
                pipe.zcard(rkey)
                _, current = pipe.execute()
                if int(current) >= limit_rpm:
                    return False
                member = f"{now:.6f}:{time.perf_counter_ns()}"
                pipe2 = r.pipeline()
                pipe2.zadd(rkey, {member: now})
                pipe2.expire(rkey, 70)
                pipe2.execute()
                return True
            except RedisError:
                pass

        with self._lock:
            q = self._rpm_hits.setdefault(key_id, deque())
            while q and q[0] < cutoff:
                q.popleft()
            if len(q) >= limit_rpm:
                return False
            q.append(now)
            return True

    # --- Cooldown & Sink-on-429 ---

    def mark_cooldown(
        self,
        provider_id: str,
        model_id: str,
        *,
        key_id: str | None = None,
        status_code: int = 500,
        sink_on_429: bool = False,
        seconds: float | None = None,
    ) -> None:
        dur = max(1, int(seconds if seconds is not None else self._default_cooldown))
        kid = key_id or "0"
        r = self._get_redis()
        if r is not None:
            ckey = f"synapse:gw:cd:{provider_id}:{kid}:{model_id}"
            try:
                r.setex(ckey, dur, "1")
                if sink_on_429 and status_code == 429 and key_id:
                    skey = f"synapse:gw:sink:{provider_id}"
                    r.zadd(skey, {key_id: time.time()})
                    r.expire(skey, 3600)
                return
            except RedisError:
                pass

        with self._lock:
            self._cooldown_until[(provider_id, kid, model_id)] = time.time() + dur
            if sink_on_429 and status_code == 429 and key_id:
                sunk_list = self._sunk.setdefault(provider_id, [])
                if key_id in sunk_list:
                    sunk_list.remove(key_id)
                sunk_list.append(key_id)

    def is_in_cooldown(
        self, provider_id: str, model_id: str, *, key_id: str | None = None
    ) -> bool:
        kid = key_id or "0"
        r = self._get_redis()
        if r is not None:
            ckey = f"synapse:gw:cd:{provider_id}:{kid}:{model_id}"
            try:
                return bool(r.exists(ckey))
            except RedisError:
                pass

        now = time.time()
        with self._lock:
            exp = self._cooldown_until.get((provider_id, kid, model_id))
            if exp is None:
                return False
            if exp <= now:
                self._cooldown_until.pop((provider_id, kid, model_id), None)
                return False
            return True

    def sink_rank(self, provider_id: str, key_id: str | None) -> int:
        if not key_id:
            return 0
        r = self._get_redis()
        if r is not None:
            skey = f"synapse:gw:sink:{provider_id}"
            try:
                rank = r.zrank(skey, key_id)
                return int(rank) + 1 if rank is not None else 0
            except RedisError:
                pass

        with self._lock:
            sunk_list = self._sunk.get(provider_id) or []
            if key_id not in sunk_list:
                return 0
            return sunk_list.index(key_id) + 1

    def provider_has_cooldown(self, provider_id: str) -> bool:
        r = self._get_redis()
        if r is not None:
            try:
                for _ in r.scan_iter(match=f"synapse:gw:cd:{provider_id}:*", count=20):
                    return True
                return False
            except RedisError:
                pass

        now = time.time()
        with self._lock:
            return any(
                pid == provider_id and exp > now
                for (pid, _, _), exp in self._cooldown_until.items()
            )

    def key_has_cooldown(self, provider_id: str, key_id: str) -> bool:
        r = self._get_redis()
        if r is not None:
            try:
                for _ in r.scan_iter(
                    match=f"synapse:gw:cd:{provider_id}:{key_id}:*", count=20
                ):
                    return True
                return False
            except RedisError:
                pass

        now = time.time()
        with self._lock:
            return any(
                pid == provider_id and kid == key_id and exp > now
                for (pid, kid, _), exp in self._cooldown_until.items()
            )

    def clear_provider_cooldown(self, provider_id: str) -> None:
        r = self._get_redis()
        if r is not None:
            try:
                keys = list(r.scan_iter(match=f"synapse:gw:cd:{provider_id}:*", count=100))
                keys.append(f"synapse:gw:sink:{provider_id}")
                if keys:
                    r.delete(*keys)
                return
            except RedisError:
                pass

        with self._lock:
            for k in [k for k in self._cooldown_until if k[0] == provider_id]:
                self._cooldown_until.pop(k, None)
            self._sunk.pop(provider_id, None)

    # --- Round-Robin Counter ---

    def next_round_robin_offset(self, scope_key: str, length: int) -> int:
        if length <= 1:
            return 0
        r = self._get_redis()
        if r is not None:
            try:
                val = int(r.incr(f"synapse:gw:rr:{scope_key}"))
                return (val - 1) % length
            except RedisError:
                pass

        with self._lock:
            idx = self._rr_counters.get(scope_key, 0)
            self._rr_counters[scope_key] = (idx + 1) % length
            return idx

    # --- Alert Deduplication Cooldown ---

    def check_alert_cooldown(self, dedup_key: str, cooldown_minutes: int) -> bool:
        window = max(60, cooldown_minutes * 60)
        r = self._get_redis()
        if r is not None:
            try:
                acquired = r.set(
                    f"synapse:gw:alert_cd:{dedup_key}", "1", nx=True, ex=window
                )
                return bool(acquired)
            except RedisError:
                pass

        now = time.time()
        with self._lock:
            last = self._alert_last_sent.get(dedup_key)
            if last is not None and (now - last) < window:
                return False
            self._alert_last_sent[dedup_key] = now
            return True

    # --- Encrypted Reversible Redaction TTL Vault ---

    def put(
        self, scope: str, placeholder: str, original: str, ttl_seconds: int
    ) -> None:
        ttl = max(60, ttl_seconds)
        encrypted = encrypt_secret(original)
        r = self._get_redis()
        if r is not None:
            try:
                r.setex(f"synapse:gw:vault:{scope}:{placeholder}", ttl, encrypted)
                return
            except RedisError:
                pass

        now = time.time()
        expires_at = now + ttl
        with self._lock:
            self._evict_expired_vault_locked(now)
            bucket = self._vault_data.setdefault(scope, {})
            if len(bucket) >= self._max_vault_entries:
                to_drop = max(1, len(bucket) // 10)
                for k in list(bucket.keys())[:to_drop]:
                    bucket.pop(k, None)
            bucket[placeholder] = (encrypted, expires_at)

    def get(self, scope: str, placeholder: str) -> str | None:
        r = self._get_redis()
        if r is not None:
            try:
                encrypted = r.get(f"synapse:gw:vault:{scope}:{placeholder}")
                if encrypted is None:
                    return None
                return decrypt_secret(str(encrypted))
            except RedisError:
                pass

        now = time.time()
        with self._lock:
            bucket = self._vault_data.get(scope)
            if not bucket:
                return None
            entry = bucket.get(placeholder)
            if not entry:
                return None
            encrypted, expires_at = entry
            if expires_at < now:
                bucket.pop(placeholder, None)
                return None
            return decrypt_secret(encrypted)

    def active_count(self, tenant_prefix: str = "") -> int:
        r = self._get_redis()
        if r is not None:
            pattern = (
                f"synapse:gw:vault:{tenant_prefix}*"
                if tenant_prefix
                else "synapse:gw:vault:*"
            )
            try:
                return sum(1 for _ in r.scan_iter(match=pattern, count=200))
            except RedisError:
                pass

        now = time.time()
        with self._lock:
            self._evict_expired_vault_locked(now)
            if tenant_prefix:
                return sum(
                    len(b)
                    for scope, b in self._vault_data.items()
                    if scope.startswith(tenant_prefix)
                )
            return sum(len(b) for b in self._vault_data.values())

    def clear_memory_state(self) -> None:
        """Reset local memory state (used in isolated unit tests)."""
        with self._lock:
            self._rpm_hits.clear()
            self._cooldown_until.clear()
            self._sunk.clear()
            self._rr_counters.clear()
            self._alert_last_sent.clear()
            self._vault_data.clear()

    def _evict_expired_vault_locked(self, now: float) -> None:
        empty_scopes = []
        for scope, bucket in self._vault_data.items():
            expired = [k for k, (_, exp) in bucket.items() if exp < now]
            for k in expired:
                bucket.pop(k, None)
            if not bucket:
                empty_scopes.append(scope)
        for scope in empty_scopes:
            self._vault_data.pop(scope, None)


gateway_runtime_state = GatewayRedisRuntimeState()


def reset_runtime_state_for_tests(state: Any | None = None) -> None:
    target = state or gateway_runtime_state
    target.clear_memory_state()
