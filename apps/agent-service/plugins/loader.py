"""Local immutable plugin slots. Only host supplied factories can create plugins."""

import asyncio
from collections import deque
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Any

from .manifest import PluginManifest
from .spi import PluginBase, PluginHealthStatus, PluginHostContext


def freeze(value):
    if isinstance(value, dict):
        return MappingProxyType({k: freeze(v) for k, v in value.items()})
    if isinstance(value, list):
        return tuple(map(freeze, value))
    return value


@dataclass(frozen=True, slots=True)
class DomainPackSnapshot:
    plugin_id: str
    semver: str
    digest: str
    content: Any

    @classmethod
    def build(cls, manifest: PluginManifest, digest: str):
        if manifest.domain_pack is None:
            raise ValueError("a domain pack is required")
        return cls(
            manifest.id,
            manifest.version,
            digest,
            freeze(manifest.domain_pack.model_dump()),
        )


class DataPlugin(PluginBase):
    def __init__(
        self,
        manifest: PluginManifest,
        digest: str,
        bound_slots=(),
        knowledge=None,
        *,
        version_id=None,
        revision=None,
    ):
        self.version_id = version_id
        self.revision = revision
        self.knowledge = freeze(knowledge or {})
        self.bound_slots = frozenset(bound_slots)
        self.manifest = manifest
        self.snapshot = DomainPackSnapshot.build(manifest, digest)

    async def health_check(self):
        missing = self.manifest.required_bindings() - self.bound_slots
        return PluginHealthStatus(
            healthy=not missing, message="missing bindings" if missing else "ok"
        )


@dataclass(slots=True)
class Slot:
    revision: int
    digest: str
    plugin: PluginBase
    in_flight: int = 0
    idle: asyncio.Event = field(default_factory=asyncio.Event)
    outcomes: deque = field(default_factory=lambda: deque(maxlen=50))
    consecutive: int = 0
    circuit_open: bool = False

    def __post_init__(self):
        self.idle.set()


class VersionedPluginLoader:
    def __init__(self, grace_seconds=30, rollback=None):
        self.grace_seconds = grace_seconds
        self.rollback = rollback
        self.slots = {}
        self.locks = {}
        self.draining = set()

    async def _drain(self, slot):
        await slot.idle.wait()
        await asyncio.sleep(self.grace_seconds)
        await slot.plugin.teardown()

    async def switch(
        self, key, revision, digest, factory, host: PluginHostContext, timeout=5
    ):
        async with self.locks.setdefault(key, asyncio.Lock()):
            old = self.slots.get(key)
            if old and revision <= old.revision:
                if revision == old.revision and old.digest != digest:
                    raise ValueError("conflicting revision")
                return False
            plugin = factory()
            try:
                async with asyncio.timeout(timeout):
                    await plugin.setup(host)
                    if not (await plugin.health_check()).healthy:
                        raise RuntimeError("plugin health check failed")
            except BaseException:
                await plugin.teardown()
                raise
            self.slots[key] = Slot(revision, digest, plugin)
            if old:
                task = asyncio.create_task(self._drain(old))
                self.draining.add(task)
                task.add_done_callback(self.draining.discard)
            return True

    @asynccontextmanager
    async def acquire(self, key):
        slot = self.slots[key]
        if slot.circuit_open:
            raise RuntimeError("plugin unavailable")
        slot.in_flight += 1
        slot.idle.clear()
        try:
            yield slot.plugin
        except Exception:
            slot.consecutive += 1
            slot.outcomes.append(False)
            ratio = (
                len(slot.outcomes) >= 10
                and slot.outcomes.count(False) / len(slot.outcomes) >= 0.3
            )
            if (
                self.slots.get(key) is slot
                and not slot.circuit_open
                and (slot.consecutive >= 5 or ratio)
            ):
                slot.circuit_open = True
                if self.rollback:
                    await self.rollback(key, slot.revision)
            raise
        else:
            slot.consecutive = 0
            slot.outcomes.append(True)
        finally:
            slot.in_flight -= 1
            if not slot.in_flight:
                slot.idle.set()

    async def shutdown(self):
        current = list(self.slots.values())
        self.slots.clear()
        await asyncio.gather(*(self._drain(s) for s in current), *self.draining)
