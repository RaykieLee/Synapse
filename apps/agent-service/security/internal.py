"""Authenticated data-plane callbacks shared across extensions."""

import json
import os
import time

import httpx

from security.signature import (
    SynapseRequestContext,
    body_sha256_hex,
    canonical_request_string,
    compute_signature,
)


async def call_synapse(
    context: SynapseRequestContext,
    suffix: str,
    payload: dict,
    *,
    submodule: str = "rag",
) -> httpx.Response:
    path = f"/api/v1/ai/internal/{submodule}/" + suffix
    body = json.dumps(payload, separators=(",", ":")).encode()
    secret = os.getenv("AGENTSCOPE_INTERNAL_TOKEN")
    if not secret:
        raise RuntimeError("AGENTSCOPE_INTERNAL_TOKEN is required for Synapse calls")
    signed = {
        "x-user-id": context.runtime_owner_id,
        "x-synapse-tenant-id": context.tenant_id,
        "x-synapse-workspace-id": context.workspace_id,
        "x-synapse-workspace-owner-id": context.workspace_owner_id,
        "x-synapse-actor-id": context.actor_user_id,
        "x-synapse-request-id": context.request_id,
        "x-synapse-timestamp": str(int(time.time())),
    }
    signature = compute_signature(
        secret,
        canonical_request_string("POST", path, "", body_sha256_hex(body), signed),
    )
    base_url = os.getenv("AGENTSCOPE_SYNAPSE_API_URL")
    if not base_url:
        raise RuntimeError("AGENTSCOPE_SYNAPSE_API_URL is required for Synapse calls")
    url = base_url.rstrip("/") + path
    async with httpx.AsyncClient(timeout=20, trust_env=False) as client:
        return await client.post(
            url,
            content=body,
            headers={
                **signed,
                **({"X-Synapse-Lease-Epoch":str(payload.get("epoch",0)), "X-Channel-Token": os.environ["AGENTSCOPE_CHANNEL_INTERNAL_TOKEN"]} if submodule in ("channel-gateway","im/groups") else {}),
                "Content-Type": "application/json",
                "X-Synapse-Signature": signature,
                "X-Tenant-ID": context.tenant_id,
                "Authorization": f"Bearer {secret}",
            },
        )
