"""Per-process plugin reconciliation. Redis never carries plugin code or credentials."""

import asyncio
import hmac
import json
import logging
import os
import socket
from contextlib import asynccontextmanager
from dataclasses import asdict

from fastapi import APIRouter, HTTPException, Request
from redis.asyncio import Redis

from security import SynapseRequestContext, get_current_synapse_context
from security.internal import call_synapse

from .control import CHANNEL, ControlSigner, reconcile_loop
from .loader import DataPlugin, VersionedPluginLoader
from .manifest import PluginManifest
from .spi import PluginHostContext

log = logging.getLogger(__name__)
SCOPES = "synapse:plugin:scopes"


class PluginRuntime:
    def __init__(self, redis, signer):
        self.redis = redis
        self.signer = signer
        self.loader = VersionedPluginLoader(rollback=self.trip)
        self.wakeup = asyncio.Event()
        self.contexts = {}
        self.pod = os.getenv("POD_NAME") or socket.gethostname()
        self.locks = {}

    async def report(self, ctx, binding, revision, healthy):
        result = await call_synapse(
            ctx,
            "report-health",
            {
                "binding_id": binding,
                "expected_revision": revision,
                "healthy": healthy,
                "pod": self.pod,
            },
            submodule="plugins",
        )
        result.raise_for_status()

    async def trip(self, key, revision):
        ctx = self.contexts[key[:2]]
        await self.report(ctx, key[2], revision, False)
        self.wakeup.set()

    async def sync(self, ctx):
        scope = (ctx.tenant_id, ctx.workspace_id)
        async with self.locks.setdefault(scope, asyncio.Lock()):
            response = await call_synapse(ctx, "desired", {}, submodule="plugins")
            response.raise_for_status()
            self.contexts[scope] = ctx
            for row in response.json():
                key = (*scope, row["binding_id"])
                manifest = PluginManifest.model_validate(row["manifest"])
                digest = row["sha256"]
                host = PluginHostContext(manifest.id, manifest.version, None, {}, {})
                try:
                    await self.loader.switch(
                        key,
                        row["revision"],
                        digest,
                        lambda m=manifest, d=digest, slots=row.get("bound_slots", []), knowledge=row.get("knowledge", {}), version_id=row["version_id"], revision=row["revision"]: (
                            DataPlugin(
                                m,
                                d,
                                slots,
                                knowledge,
                                version_id=version_id,
                                revision=revision,
                            )
                        ),
                        host,
                    )
                except (RuntimeError, TimeoutError, ValueError):
                    await self.report(ctx, key[2], row["revision"], False)
                    continue
                slot = self.loader.slots[key]
                if slot.revision == row["revision"] and not slot.circuit_open:
                    await self.report(ctx, key[2], row["revision"], True)

    async def refresh(self, ctx):
        if self.redis:
            envelope = asdict(ctx)
            envelope.pop("tool_policy", None)
            field = f"{ctx.tenant_id}:{ctx.workspace_id}"
            await self.redis.hset(
                SCOPES,
                field,
                json.dumps({"context": envelope, "mac": self.signer.mac(envelope)}),
            )
            await self.redis.publish(
                CHANNEL,
                self.signer.sign(
                    {
                        "tenant_id": ctx.tenant_id,
                        "workspace_id": ctx.workspace_id,
                        "action": "refresh",
                    }
                ),
            )
        await self.sync(ctx)

    async def reconcile(self):
        try:
            if self.redis:
                async for _, raw in self.redis.hscan_iter(SCOPES):
                    saved = json.loads(raw)
                    if hmac.compare_digest(
                        self.signer.mac(saved["context"]), saved["mac"]
                    ):
                        ctx = SynapseRequestContext(**saved["context"])
                        self.contexts[(ctx.tenant_id, ctx.workspace_id)] = ctx
        except Exception:
            log.warning("Plugin scope discovery unavailable")
        for ctx in list(self.contexts.values()):
            try:
                await self.sync(ctx)
            except Exception:
                log.warning("Plugin sync pending for workspace %s", ctx.workspace_id)

    async def listen(self):
        while True:
            try:
                async with self.redis.pubsub() as sub:
                    await sub.subscribe(CHANNEL)
                    async for message in sub.listen():
                        if message["type"] == "message" and self.signer.verify(
                            message["data"]
                        ):
                            self.wakeup.set()
            except Exception:
                log.warning("Plugin control disconnected, retrying")
                await asyncio.sleep(5)


@asynccontextmanager
async def lifespan(app):
    secret = os.getenv("AGENTSCOPE_PLUGIN_CONTROL_SECRET", "")
    signer = ControlSigner(secret.encode()) if secret else None
    redis = (
        Redis(
            host=os.getenv("AGENTSCOPE_REDIS_HOST", "agent-redis"),
            port=int(os.getenv("AGENTSCOPE_REDIS_PORT", "6379")),
            db=int(os.getenv("AGENTSCOPE_REDIS_DB", "0")),
            password=os.getenv("AGENTSCOPE_REDIS_PASSWORD") or None,
            socket_connect_timeout=3,
        )
        if signer
        else None
    )
    runtime = PluginRuntime(redis, signer)
    app.state.plugins = runtime
    tasks = [asyncio.create_task(reconcile_loop(runtime.reconcile, runtime.wakeup))]
    if redis:
        tasks.append(asyncio.create_task(runtime.listen()))
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        runtime.loader.grace_seconds = 0
        await runtime.loader.shutdown()
        if redis:
            await redis.aclose()


router = APIRouter(
    prefix="/synapse/workspace/plugins", lifespan=lifespan, include_in_schema=False
)


@router.post("/refresh")
async def refresh(request: Request):
    ctx = get_current_synapse_context()
    if ctx is None:
        raise HTTPException(403, "signed context required")
    await request.app.state.plugins.refresh(ctx)
    return {"accepted": True}
