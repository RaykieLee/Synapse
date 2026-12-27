"""Post-commit wakeups carry scope only. Periodic heartbeat is authoritative."""

import hashlib
import hmac
import json
import logging
import os
import time
from uuid import uuid4

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from redis import Redis, RedisError


def notify(workspace, channel_id):
    secret = os.getenv("AGENTSCOPE_CHANNEL_INTERNAL_TOKEN", "").encode()
    if len(secret) < 32:
        return
    key = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=None,
        info=b"synapse-im-control-hmac-v1",
    ).derive(secret)
    body = {
        "tenant_id": str(workspace.tenant_id),
        "workspace_id": str(workspace.workspace_id),
        "channel_id": str(channel_id),
        "event_id": str(uuid4()),
        "issued_at": int(time.time()),
    }
    body["hmac"] = hmac.new(
        key,
        json.dumps(body, sort_keys=True, separators=(",", ":")).encode(),
        hashlib.sha256,
    ).hexdigest()
    try:
        with Redis(
            host=os.getenv("AGENTSCOPE_REDIS_HOST", "agent-redis"),
            port=int(os.getenv("AGENTSCOPE_REDIS_PORT", "6379")),
            db=int(os.getenv("AGENTSCOPE_REDIS_DB", "0")),
            password=os.getenv("AGENTSCOPE_REDIS_PASSWORD") or None,
            socket_connect_timeout=1,
            socket_timeout=1,
        ) as client:
            client.publish("synapse:cfg:broadcast", json.dumps(body))
    except RedisError:
        logging.getLogger(__name__).warning("Channel refresh deferred to heartbeat")
