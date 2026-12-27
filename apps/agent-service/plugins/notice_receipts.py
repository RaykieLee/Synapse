"""Short-lived proof of a positive platform receipt, even if the RPC response is lost."""

import hmac
import os
from uuid import UUID

from redis.asyncio import Redis
from redis.exceptions import RedisError


async def remember(envelope):
    try:
        uid = UUID(envelope.envelope_id)
    except ValueError:
        return
    secret = os.getenv("AGENTSCOPE_CHANNEL_INTERNAL_TOKEN", "")
    if len(secret) < 32 or not os.getenv("AGENTSCOPE_REDIS_HOST"):
        return
    key = f"synapse:{{{envelope.tenant_id}:{envelope.workspace_id}}}:notice-receipt:{envelope.channel_id}:{envelope.revision}:{uid}"
    proof = hmac.digest(secret.encode(), key.encode(), "sha256").hex()
    try:
        async with Redis(
            host=os.environ["AGENTSCOPE_REDIS_HOST"],
            port=int(os.getenv("AGENTSCOPE_REDIS_PORT", "6379")),
            db=int(os.getenv("AGENTSCOPE_REDIS_DB", "0")),
            password=os.getenv("AGENTSCOPE_REDIS_PASSWORD") or None,
            socket_timeout=1,
            socket_connect_timeout=1,
        ) as redis:
            await redis.set(key, proof, ex=604800, nx=True)
    except RedisError:
        pass
