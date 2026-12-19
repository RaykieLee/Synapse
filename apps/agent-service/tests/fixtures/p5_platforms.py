"""Loopback-only simulated platform APIs. Never use this fixture with real credentials."""

import json

from fastapi import FastAPI, HTTPException, Request

app = FastAPI()
configured = {}
received = []


@app.post("/configure")
async def configure(request: Request):
    configured.update(await request.json())
    return {"ok": True}


@app.get("/evidence")
async def evidence():
    return received


def check(condition):
    if not condition:
        raise HTTPException(401, "Fixture credential mismatch")


@app.post("/open-apis/auth/v3/tenant_access_token/internal")
async def feishu_auth(request: Request):
    body = await request.json()
    check(body == {"app_id": configured.get("feishu_app"), "app_secret": configured.get("feishu_secret")})
    return {"code": 0, "tenant_access_token": "p5-fixture-feishu-access"}


@app.post("/open-apis/im/v1/messages/{message_id}/reply")
async def feishu_reply(message_id: str, request: Request):
    check(request.headers.get("authorization") == "Bearer p5-fixture-feishu-access")
    body = await request.json()
    received.append({"platform": "feishu", "id": message_id, "text": json.loads(body["content"])["text"]})
    return {"code": 0}


@app.post("/v1.0/oauth2/accessToken")
async def ding_auth(request: Request):
    body = await request.json()
    check(body == {"appKey": configured.get("ding_id"), "appSecret": configured.get("ding_secret")})
    return {"accessToken": "p5-fixture-ding-access"}


@app.post("/v1.0/robot/{action}")
@app.post("/v1.0/robot/{action}/send")
@app.post("/v1.0/robot/{action}/batchSend")
async def ding_send(action: str, request: Request):
    check(request.headers.get("x-acs-dingtalk-access-token") == "p5-fixture-ding-access")
    body = await request.json()
    check(body.get("robotCode") == configured.get("ding_code"))
    received.append({"platform": "dingtalk", "target": body.get("openConversationId") or body.get("userIds"), "text": json.loads(body["msgParam"])["content"]})
    return {"processQueryKey": "ding-fixture-reply"}


@app.get("/api/v10/oauth2/applications/@me")
async def discord_auth(request: Request):
    check(request.headers.get("authorization") == "Bot " + configured.get("discord_token", ""))
    return {"id": configured["discord_app"], "verify_key": configured["discord_key"]}


@app.patch("/api/v10/webhooks/{application_id}/{token}/messages/@original")
async def discord_reply(application_id: str, token: str, request: Request):
    check(application_id == configured.get("discord_app") and token.startswith("p5-fixture-interaction-"))
    body = await request.json()
    check(body.get("allowed_mentions") == {"parse": []})
    received.append({"platform": "discord", "text": body["content"]})
    return {"id": "p5-fixture-discord-reply"}
