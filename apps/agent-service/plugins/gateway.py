"""Redis primitives for the dedicated long-lived channel worker."""

import asyncio
import hashlib
import json
from contextlib import suppress
from uuid import uuid4

from .channels import OutboundEnvelope
from .control import ControlSigner

ACQUIRE = """
if redis.call('EXISTS',KEYS[1])==1 then return 0 end
if tonumber(redis.call('GET',KEYS[2]) or '0')<tonumber(ARGV[3]) then redis.call('SET',KEYS[2],ARGV[3]) end
local epoch=redis.call('INCR',KEYS[2])
redis.call('PSETEX',KEYS[1],ARGV[2],ARGV[1]..':'..epoch)
return epoch
"""
CAS = """
if redis.call('GET',KEYS[1])~=ARGV[1] then return 0 end
if ARGV[2]=='0' then return redis.call('DEL',KEYS[1]) end
return redis.call('PEXPIRE',KEYS[1],ARGV[2])
"""
PUBLISH = """
if not redis.call('SET',KEYS[3],'1','NX','EX',86400) then return 0 end
if ARGV[2]=='1' then redis.call('HSET',KEYS[2],ARGV[1],ARGV[3]) end
redis.call('RPUSH',KEYS[1],ARGV[3])
return 1
"""
POP = """
if redis.call('GET',KEYS[1])~=ARGV[1] then return redis.error_reply('lost lease') end
local raw=redis.call('LPOP',KEYS[2])
if not raw then return nil end
local item=cjson.decode(raw)
if item.reliable then redis.call('HSET',KEYS[3],item.envelope_id,ARGV[1]) end
return raw
"""
ACK = """
if redis.call('GET',KEYS[1])~=ARGV[1] or redis.call('HGET',KEYS[2],ARGV[2])~=ARGV[1] then return 0 end
redis.call('HDEL',KEYS[2],ARGV[2])
if ARGV[3]=='retry' then
 local raw=redis.call('HGET',KEYS[3],ARGV[2])
 if raw then redis.call('RPUSH',KEYS[4],raw) end
else redis.call('HDEL',KEYS[3],ARGV[2]) end
return 1
"""


class GatewayLease:
    def __init__(self, redis, ref, pod, ttl=30000):
        self.redis, self.ref, self.pod, self.ttl = redis, ref, pod, ttl
        self.prefix = f"synapse:{{{ref.tenant_id}:{ref.workspace_id}}}:im:"
        self.key = self.prefix + "gateway-lease:" + str(ref.channel_id)
        self.queue = self.prefix + "outbound:" + str(ref.channel_id)
        self.log = self.prefix + "outbound-log:" + str(ref.channel_id)
        self.epoch = 0

    @property
    def token(self):
        return f"{self.pod}:{self.epoch}"

    async def acquire(self, floor=0):
        epoch = await self.redis.eval(
            ACQUIRE, 2, self.key, self.key + ":epoch", self.pod, self.ttl, floor
        )
        if epoch:
            self.epoch = epoch
        return bool(epoch)

    async def renew(self):
        return bool(await self.redis.eval(CAS, 1, self.key, self.token, self.ttl))

    async def release(self):
        return bool(await self.redis.eval(CAS, 1, self.key, self.token, 0))

    async def enqueue(self, envelope):
        if any(
            getattr(envelope, k) != getattr(self.ref, k)
            for k in ("tenant_id", "workspace_id", "channel_id", "revision")
        ):
            raise ValueError("invalid envelope scope")
        dedup = (
            self.log
            + ":seen:"
            + hashlib.sha256(envelope.envelope_id.encode()).hexdigest()
        )
        return bool(
            await self.redis.eval(
                PUBLISH,
                3,
                self.queue,
                self.log,
                dedup,
                envelope.envelope_id,
                int(envelope.reliable),
                envelope.model_dump_json(),
            )
        )

    async def pop(self):
        raw = await self.redis.eval(
            POP, 3, self.key, self.queue, self.log + ":pending", self.token
        )
        if not raw:
            return None
        item = OutboundEnvelope.model_validate_json(raw)
        if any(
            getattr(item, k) != getattr(self.ref, k)
            for k in ("tenant_id", "workspace_id", "channel_id", "revision")
        ):
            raise ValueError("stale outbound envelope")
        return item

    async def ack(self, item, retry=False):
        return bool(
            await self.redis.eval(
                ACK,
                4,
                self.key,
                self.log + ":pending",
                self.log,
                self.queue,
                self.token,
                item.envelope_id,
                "retry" if retry else "sent",
            )
        )

    async def group_operation(self, key, operation):
        digest = hashlib.sha256(
            f"{self.ref.tenant_id}\n{self.ref.workspace_id}\n{self.ref.channel_id}\n{key}".encode()
        ).hexdigest()
        name = self.prefix + "group-op:" + digest
        nonce = uuid4().hex
        if not await self.redis.eval(
            "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('SET',KEYS[2],ARGV[2],'NX','EX',86400) end",
            2,
            self.key,
            name,
            self.token,
            nonce,
        ):
            return None
        result = await operation()
        if not await self.redis.eval(
            "if redis.call('GET',KEYS[1])==ARGV[1] and redis.call('GET',KEYS[2])==ARGV[2] then return redis.call('SET',KEYS[2],ARGV[3],'EX',86400) end",
            2,
            self.key,
            name,
            self.token,
            nonce,
            json.dumps(result),
        ):
            raise RuntimeError("group operation outcome unknown")
        return result


class GatewayRunner:
    """The host supplies authorized snapshots and a signed heartbeat callback."""

    def __init__(self, lease, secret):
        self.lease = lease
        self.signer = ControlSigner(secret, b"synapse-im-control-hmac-v1")
        self.refresh = asyncio.Event()

    def notify(self, raw):
        event = self.signer.verify(raw)
        if event and all(
            event.get(k) == str(getattr(self.lease.ref, k))
            for k in ("tenant_id", "workspace_id", "channel_id")
        ):
            self.refresh.set()

    async def run(self, plugin, host, heartbeat, floor=0):
        if not await self.lease.acquire(floor):
            return False
        task = None
        try:
            if not await heartbeat(self.lease):
                return False
            task = asyncio.create_task(plugin.start_gateway(host))
            while not task.done():
                try:
                    await asyncio.wait_for(self.refresh.wait(), self.lease.ttl / 3000)
                except TimeoutError:
                    pass
                self.refresh.clear()
                if not await self.lease.renew() or not await heartbeat(self.lease):
                    return False
            await task
            return True
        finally:
            if task:
                task.cancel()
                with suppress(asyncio.CancelledError, Exception):
                    await task
            try:
                await plugin.stop_gateway()
            finally:
                await self.lease.release()


async def heartbeat(ctx, lease):
    from security.internal import call_synapse

    result = await call_synapse(
        ctx,
        "heartbeat",
        {
            "channel_id": str(lease.ref.channel_id),
            "revision": lease.ref.revision,
            "pod": lease.pod,
            "epoch": lease.epoch,
        },
        submodule="channel-gateway",
    )
    return result.is_success and result.json().get("epoch") == lease.epoch
