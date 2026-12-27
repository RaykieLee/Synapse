import asyncio
import json
import os
from datetime import datetime,UTC
from uuid import uuid4
from unittest.mock import AsyncMock
from redis.asyncio import Redis
import pytest
from pydantic import SecretStr
from plugins.channels import ScopedChannelRef,OutboundEnvelope
from plugins.gateway import GatewayLease,GatewayRunner
from plugins.webhook import WEBHOOKS
from extensions import im_platforms

def test_webhook():
    plugin=WEBHOOKS["feishu"]
    credentials={"verification_token":SecretStr("token")}
    raw=json.dumps({"type":"url_verification","challenge":"hello","token":"token"}).encode()
    result=plugin.verify_webhook(raw,{},credentials,{})
    assert result.kind=="challenge" and result.acknowledgement=={"challenge":"hello"}
    with pytest.raises(im_platforms.Rejected):
        plugin.verify_webhook(raw,{},{"verification_token":SecretStr("invalid")},{})


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv("SYNAPSE_TEST_REDIS"),reason="isolated Redis required")
async def test_redis_takeover():
    ref=ScopedChannelRef(tenant_id=uuid4(),workspace_id=uuid4(),channel_id=uuid4(),platform="fixture",plugin_id="fixture",plugin_version="1",revision=1,authority_user_id=uuid4())
    async with Redis.from_url(os.environ["SYNAPSE_TEST_REDIS"]) as r:
        a,b=[GatewayLease(r,ref,p) for p in ("a","b")]
        assert await a.acquire(5) and a.epoch==6
        assert not await b.acquire()
        event=OutboundEnvelope(envelope_id="abc",tenant_id=ref.tenant_id,workspace_id=ref.workspace_id,channel_id=ref.channel_id,revision=1,kind="text",created_at=datetime.now(UTC),reliable=True)
        assert await a.enqueue(event) and not await b.enqueue(event)
        assert await a.pop()==event
        assert await a.ack(event,retry=True)
        await r.pexpire(a.key,1)
        await asyncio.sleep(.03)
        assert await b.acquire() and b.epoch==7
        assert not await a.renew() and not await a.release()
        assert await b.pop()==event
        assert not await a.ack(event)
        assert await b.ack(event) and not await b.pop()
        op=AsyncMock(return_value={"group":"demo"})
        await asyncio.gather(*(b.group_operation("same",op) for _ in range(8)))
        assert op.await_count==1
        runner=GatewayRunner(b,b"fixture-"*8)
        raw=runner.signer.sign({k:str(getattr(ref,k)) for k in ("tenant_id","workspace_id","channel_id")})
        runner.notify(raw)
        assert runner.refresh.is_set()
        runner.refresh.clear()
        runner.notify(raw)
        assert not runner.refresh.is_set()
        assert await b.release()
