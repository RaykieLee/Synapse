import asyncio
import json
from contextlib import suppress
from unittest.mock import AsyncMock

import pytest

from plugins.control import ControlSigner, reconcile_loop
from plugins.loader import VersionedPluginLoader
from plugins.spi import PluginBase, PluginHealthStatus, PluginHostContext

HOST = PluginHostContext("test", "1.0.0", None, {}, {})


class Fixture(PluginBase):
    def __init__(self, ok=True):
        self.ok = ok
        self.disposed = False

    async def health_check(self):
        return PluginHealthStatus(self.ok)

    async def teardown(self):
        self.disposed = True


@pytest.mark.asyncio
async def test_drain_cancel_and_bad_probe():
    loader = VersionedPluginLoader(0)
    old = Fixture()
    await loader.switch("a", 1, "v1", lambda: old, HOST)
    bad = Fixture(False)
    with pytest.raises(RuntimeError):
        await loader.switch("a", 2, "v2", lambda: bad, HOST)
    assert bad.disposed and loader.slots["a"].plugin is old
    entered = asyncio.Event()

    async def turn():
        async with loader.acquire("a"):
            entered.set()
            await asyncio.Event().wait()

    task = asyncio.create_task(turn())
    await entered.wait()
    await loader.switch("a", 2, "v2", Fixture, HOST)
    async with loader.acquire("a") as new:
        assert new is not old and not old.disposed
    task.cancel()
    with suppress(asyncio.CancelledError):
        await task
    await asyncio.gather(*loader.draining)
    assert old.disposed and loader.slots["a"].in_flight == 0
    assert not await loader.switch("a", 1, "v1", Fixture, HOST)
    await loader.shutdown()


@pytest.mark.asyncio
async def test_circuit_and_reconciliation():
    rollback = AsyncMock()
    loader = VersionedPluginLoader(0, rollback)
    await loader.switch("a", 4, "v4", Fixture, HOST)
    for _ in range(5):
        with pytest.raises(ValueError):
            async with loader.acquire("a"):
                raise ValueError
    rollback.assert_awaited_once_with("a", 4)
    assert loader.slots["a"].in_flight == 0
    with pytest.raises(RuntimeError):
        async with loader.acquire("a"):
            pytest.fail()
    calls = 0
    synced = asyncio.Event()

    async def sync():
        nonlocal calls
        calls += 1
        if calls == 2:
            await loader.switch("a", 5, "v3", Fixture, HOST)
            synced.set()

    task = asyncio.create_task(reconcile_loop(sync, asyncio.Event(), 0.02))
    await asyncio.wait_for(synced.wait(), 1)
    task.cancel()
    with suppress(asyncio.CancelledError):
        await task
    assert loader.slots["a"].digest == "v3"
    await loader.shutdown()


def test_control_replay_and_tamper():
    signer = ControlSigner(b"x" * 32)
    message = signer.sign({"action": "refresh"})
    assert signer.verify(message.replace("refresh", "invalid")) is None
    assert signer.verify(message)["action"] == "refresh"
    assert signer.verify(message) is None
    expired = json.loads(message)
    expired.pop("hmac")
    expired["issued_at"] -= 120
    assert signer.verify(json.dumps({**expired, "hmac": signer.mac(expired)})) is None
