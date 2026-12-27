"""Text-only HTTP webhook adapters for supported IM platforms."""

import base64
import hashlib
import hmac
import json
import os
import re
import time
import uuid
from typing import Annotated, Literal
from urllib.parse import quote, urlsplit

import httpx
from cryptography.hazmat.primitives import padding
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from pydantic import BaseModel, Field, SecretStr, StringConstraints

Platform = Literal["feishu", "dingtalk", "discord"]
ExternalId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=8000)]
ORIGINS = {"feishu": "https://open.feishu.cn", "dingtalk": "https://api.dingtalk.com", "discord": "https://discord.com/api/v10"}


class Event(BaseModel):
    message_id: ExternalId
    chat_id: ExternalId
    sender_id: ExternalId
    guild_id: ExternalId | None = None
    thread_id: ExternalId | None = None
    text: Text
    group: bool = False
    mentioned: bool = False
    reply_token: SecretStr | None = None


class Verification(BaseModel):
    kind: Literal["challenge", "ignored", "message","card_action"]
    card_action: dict | None=None
    event: Event | None = None
    acknowledgement: dict[str, str | int] = Field(default_factory=dict)


class Rejected(Exception):
    pass


def equal(left: str, right: str) -> bool:
    return hmac.compare_digest(left.encode(), right.encode())


def fresh(value: str, *, milliseconds: bool = False) -> None:
    if not value.isascii() or not value.isdecimal() or len(value) > 16:
        raise Rejected
    if abs(time.time() - int(value) / (1000 if milliseconds else 1)) > 300:
        raise Rejected


def _feishu(raw, headers, config):
    encrypt_key = config.get("encrypt_key")
    token = config.get("verification_token")
    data = json.loads(raw)
    if encrypt_key:
        timestamp = headers["x-lark-request-timestamp"]
        fresh(timestamp)
        nonce = headers["x-lark-request-nonce"]
        expected = hashlib.sha256((timestamp + nonce + encrypt_key).encode() + raw).hexdigest()
        if not equal(expected, headers["x-lark-signature"]):
            raise Rejected
        if "encrypt" in data:
            blob = base64.b64decode(data["encrypt"], validate=True)
            key = hashlib.sha256(encrypt_key.encode()).digest()
            decryptor = Cipher(algorithms.AES(key), modes.CBC(blob[:16])).decryptor()
            unpad = padding.PKCS7(128).unpadder()
            data = json.loads(unpad.update(decryptor.update(blob[16:]) + decryptor.finalize()) + unpad.finalize())
    elif not token:
        raise Rejected
    if token and not equal((data.get("header") or {}).get("token", data.get("token", "")), token):
        raise Rejected
    if data.get("type") == "url_verification":
        challenge = data["challenge"]
        if not isinstance(challenge, str) or not 1 <= len(challenge) <= 512:
            raise Rejected
        return Verification(kind="challenge", acknowledgement={"challenge": challenge})
    header = data["header"]
    if header["app_id"] != config["app_id"]:
        raise Rejected
    if header.get("event_type")=="card.action.trigger":
        if not encrypt_key:
            raise Rejected
        app_event=data["event"]
        action=app_event["action"]["value"]
        if action.get("v")!=2 or action.get("action") not in ("confirm","cancel","submit") or action.get("button_id")!=action["action"]:
            raise Rejected
        context=app_event["context"]
        return Verification(kind="card_action",card_action={"sender":app_event["operator"]["open_id"],"chat":context["open_chat_id"],"message":context["open_message_id"],"event_id":header["event_id"],"action":action["action"],"inputs":app_event["action"].get("form_value",{}),"version":2})
    if header.get("event_type") != "im.message.receive_v1":
        return Verification(kind="ignored")
    event = data["event"]
    sender = event["sender"]
    msg = event["message"]
    if sender.get("sender_type") != "user" or msg.get("message_type") != "text":
        return Verification(kind="ignored")
    text = json.loads(msg["content"])["text"]
    bot = config.get("bot_open_id")
    mentions = [item for item in (msg.get("mentions") or []) if bot and item.get("id", {}).get("open_id") == bot]
    for mention in mentions:
        if mention.get("key"):
            text = text.replace(mention["key"], " ")
    if not text.strip():
        return Verification(kind="ignored")
    return Verification(kind="message", event=Event(
        message_id=msg["message_id"], chat_id=msg["chat_id"],
        sender_id=sender["sender_id"]["open_id"], thread_id=msg.get("thread_id") or msg.get("root_id"),
        text=text, group=msg.get("chat_type") != "p2p", mentioned=bool(mentions),
    ))


def _dingtalk(raw, headers, config):
    timestamp = headers["timestamp"]
    fresh(timestamp, milliseconds=True)
    secret = config["client_secret"]
    digest = hmac.digest(secret.encode(), f"{timestamp}\n{secret}".encode(), "sha256")
    if not equal(base64.b64encode(digest).decode(), headers["sign"]):
        raise Rejected
    data = json.loads(raw)
    if data["robotCode"] != config["robot_code"]:
        raise Rejected
    if data.get("msgtype") != "text":
        return Verification(kind="ignored")
    return Verification(kind="message", event=Event(
        message_id=data["msgId"], chat_id=data["conversationId"],
        sender_id=data.get("senderStaffId") or data["senderId"], text=data["text"]["content"],
        group=str(data.get("conversationType")) != "1", mentioned=data.get("isInAtList") is True,
    ))


def _discord(raw, headers, config):
    timestamp = headers["x-signature-timestamp"]
    fresh(timestamp)
    public_key = Ed25519PublicKey.from_public_bytes(bytes.fromhex(config["public_key"]))
    public_key.verify(bytes.fromhex(headers["x-signature-ed25519"]), timestamp.encode() + raw)
    data = json.loads(raw)
    if data.get("type") == 1:
        return Verification(kind="challenge", acknowledgement={"type": 1})
    if data.get("application_id") != config["application_id"]:
        raise Rejected
    command = data.get("data", {})
    if data.get("type") != 2 or command.get("name") != "ask":
        return Verification(kind="ignored", acknowledgement={"type": 4})
    text = next((o.get("value") for o in command.get("options", []) if o.get("name") == "message" and o.get("type") == 3), None)
    token = data["token"]
    if not re.fullmatch(r"[A-Za-z0-9_.-]{1,256}", token):
        raise Rejected
    return Verification(kind="message", acknowledgement={"type": 5}, event=Event(
        message_id=data["id"], chat_id=data["channel_id"],
        sender_id=((data.get("member") or {}).get("user") or data["user"])["id"],
        guild_id=data.get("guild_id"), thread_id=(data.get("channel") or {}).get("id"),
        group=bool(data.get("guild_id")), mentioned=True, text=text, reply_token=token,
    ))


def verify(platform, raw, headers, config) -> Verification:
    return {"feishu": _feishu, "dingtalk": _dingtalk, "discord": _discord}[platform](raw, headers, config)


def platform_origin(platform: Platform) -> str:
    if os.getenv("ENVIRONMENT") == "local" and os.getenv("AGENTSCOPE_CHANNEL_ALLOW_LOCAL_TEST_ORIGIN") == "true":
        origin = os.environ["AGENTSCOPE_CHANNEL_TEST_ORIGIN"]
        raw = urlsplit(origin)
        if raw.port and origin == f"http://127.0.0.1:{raw.port}":
            return origin + ("/api/v10" if platform == "discord" else "")
        raise ValueError("Invalid local channel fixture origin")
    return ORIGINS[platform]


async def _request(client, method, path, **kwargs):
    response = await client.request(method, path, **kwargs)
    response.raise_for_status()
    data = response.json() if response.content else {}
    if not isinstance(data, dict) or data.get("code", 0) != 0 or data.get("errcode", 0) != 0:
        raise Rejected
    return data


async def _token(client, platform, config):
    if platform == "feishu":
        data = await _request(client, "POST", "/open-apis/auth/v3/tenant_access_token/internal", json={
            "app_id": config["app_id"], "app_secret": config["app_secret"],
        })
        token = data["tenant_access_token"]
    else:
        data = await _request(client, "POST", "/v1.0/oauth2/accessToken", json={
            "appKey": config["client_id"], "appSecret": config["client_secret"],
        })
        token = data["accessToken"]
    if not isinstance(token, str) or not token:
        raise Rejected
    return token


async def health(platform: Platform, config):
    async with httpx.AsyncClient(base_url=platform_origin(platform), timeout=6, follow_redirects=False, trust_env=False) as client:
        if platform == "discord":
            data = await _request(client, "GET", "oauth2/applications/@me", headers={"Authorization": f"Bot {config['bot_token']}"})
            if data.get("id") != config["application_id"] or not equal(data.get("verify_key", ""), config["public_key"]):
                raise Rejected
        else:
            await _token(client, platform, config)


async def deliver(platform: Platform, config, event: Event, text: str, scope: str, card=None, mode="reply"):
    if mode=="notice" and (event.chat_id!=event.sender_id or event.sender_id!=config.get("owner_open_id")):
        raise Rejected
    if mode!="reply" and ((mode=="terminal" and platform!="feishu") or event.group or card):
        raise Rejected
    async with httpx.AsyncClient(base_url=platform_origin(platform), timeout=6, follow_redirects=False, trust_env=False) as client:
        if platform == "discord":
            if mode=="notice":
                if not re.fullmatch(r"[0-9]{1,20}",event.sender_id):
                    raise Rejected
                headers={"Authorization": f"Bot {config['bot_token']}"}
                dm=await _request(client,"POST","users/@me/channels",headers=headers,json={"recipient_id":event.sender_id})
                channel=dm.get("id","")
                if not re.fullmatch(r"[0-9]{1,20}",channel) or dm.get("type")!=1:
                    raise Rejected
                sent=await _request(client,"POST",f"channels/{channel}/messages",headers=headers,json={"content":text[:1900],"allowed_mentions":{"parse":[]},"nonce":uuid.uuid5(uuid.NAMESPACE_URL,scope+event.message_id).hex[:24],"enforce_nonce":True})
                if not sent.get("id"):
                    raise Rejected
                return sent["id"]
            token = event.reply_token.get_secret_value() if event.reply_token else ""
            if not re.fullmatch(r"[A-Za-z0-9_.-]{1,256}", token):
                raise Rejected
            app_id = quote(config["application_id"], safe="")
            if not app_id.isdecimal():
                raise Rejected
            await _request(client, "PATCH", f"webhooks/{app_id}/{token}/messages/@original",
                           json={"content": text[:1900], "allowed_mentions": {"parse": []}})
        elif platform == "feishu":
            token = await _token(client, platform, config)
            delivery_id = str(
                uuid.uuid5(uuid.NAMESPACE_URL, f"{scope}:{event.message_id}")
            )
            message_id = quote(event.message_id, safe="")
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,200}", message_id):
                raise Rejected
            headers = {"Authorization": f"Bearer {token}"}
            if mode == "notice":
                recipient = config["owner_open_id"]
                if event.sender_id != recipient or event.chat_id != recipient:
                    raise Rejected
                await _request(
                    client,
                    "POST",
                    "/open-apis/im/v1/messages?receive_id_type=open_id",
                    headers=headers,
                    json={
                        "receive_id": recipient,
                        "msg_type": "text",
                        "content": json.dumps(
                            {"text": text[:5000]}, ensure_ascii=False
                        ),
                        "uuid": delivery_id,
                    },
                )
                return ""
            if mode == "terminal":
                content = json.dumps(
                    {
                        "elements": [
                            {
                                "tag": "div",
                                "text": {"tag": "plain_text", "content": text[:500]},
                            }
                        ]
                    },
                    ensure_ascii=False,
                )
                response = await client.patch(
                    f"/open-apis/im/v1/messages/{message_id}",
                    headers=headers,
                    json={"content": content},
                )
                response.raise_for_status()
                code = response.json()["code"]
                if code == 0:
                    return event.message_id
                if code not in {230001,230020,230025}:
                    raise Rejected
                text="原卡片已失效。"+text
            sent=await _request(client, "POST", f"/open-apis/im/v1/messages/{message_id}/reply",
                           headers={"Authorization": f"Bearer {token}"}, json={
                               "msg_type": "interactive" if card else "text", "content": json.dumps(card or {"text": text[:5000]}, ensure_ascii=False,separators=(",",":")), "uuid": delivery_id,
                           })
            return sent.get("data",{}).get("message_id","")
        else:
            token = await _token(client, platform, config)
            path = "groupMessages/send" if event.group else "oToMessages/batchSend"
            target = {"openConversationId": event.chat_id} if event.group else {"userIds": [event.sender_id]}
            sent = await _request(client, "POST", f"/v1.0/robot/{path}", headers={"x-acs-dingtalk-access-token": token}, json={
                "robotCode": config["robot_code"], "msgKey": "sampleText", "msgParam": json.dumps({"content": text[:5000]}, ensure_ascii=False), **target,
            })
            if mode=="notice" and (not sent.get("processQueryKey") or sent.get("invalidStaffIdList") or sent.get("flowControlledStaffIdList")):
                raise Rejected
