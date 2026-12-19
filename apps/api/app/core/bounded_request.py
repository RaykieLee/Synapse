"""ASGI receive wrapper for bounded JSON and multipart endpoints."""

from fastapi import HTTPException, Request
from fastapi.routing import APIRoute


class BoundedRequestRoute(APIRoute):
    max_body_bytes = 12 * 1024 * 1024

    def get_route_handler(self):
        handle = super().get_route_handler()

        async def bounded(request: Request):
            declared = request.headers.get("content-length", "")
            if declared.isdecimal() and int(declared) > self.max_body_bytes:
                raise HTTPException(413, "Request body too large")
            received = 0

            async def receive():
                nonlocal received
                frame = await request.receive()
                if frame["type"] == "http.request":
                    received += len(frame.get("body", b""))
                    if received > self.max_body_bytes:
                        raise HTTPException(413, "Request body too large")
                return frame

            return await handle(Request(request.scope, receive, request._send))

        return bounded
