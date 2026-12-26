"""Scoped wake-ups only. Authoritative versions always come from the API."""

import asyncio
import hashlib
import hmac
import json
import time
from uuid import uuid4

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

CHANNEL = "synapse:plugin:control"


class ControlSigner:
    def __init__(self, secret: bytes, info=b"synapse-plugin-control-hmac-v1"):
        if len(secret) < 32:
            raise ValueError("configure a control secret of at least 32 bytes")
        self.key = HKDF(
            algorithm=hashes.SHA256(), length=32, salt=None, info=info
        ).derive(secret)
        self.seen = {}

    def mac(self, event):
        return hmac.new(
            self.key,
            json.dumps(event, sort_keys=True, separators=(",", ":")).encode(),
            hashlib.sha256,
        ).hexdigest()

    def sign(self, payload):
        event = {**payload, "event_id": str(uuid4()), "issued_at": int(time.time())}
        return json.dumps({**event, "hmac": self.mac(event)})

    def verify(self, raw):
        if len(raw) > 4096:
            return None
        try:
            event = json.loads(raw)
            signature = event.pop("hmac")
            if not hmac.compare_digest(self.mac(event), signature):
                return None
            now = time.time()
            if abs(now - event["issued_at"]) > 60:
                return None
            self.seen = {k: v for k, v in self.seen.items() if v >= now}
            if event["event_id"] in self.seen:
                return None
            self.seen[event["event_id"]] = event["issued_at"] + 60
            return event
        except (TypeError, KeyError, ValueError, AttributeError):
            return None


async def reconcile_loop(sync, wakeup: asyncio.Event, interval=30):
    while True:
        wakeup.clear()
        await sync()
        try:
            await asyncio.wait_for(wakeup.wait(), interval)
        except TimeoutError:
            pass
