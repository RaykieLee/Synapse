"""Declarative, size-bounded cards. Callbacks never carry tool arguments."""

import json
import re
import time

from pydantic import ValidationError

from .channels import CardActionEvent, CardCodecPlugin, EncodedCard, PlanCardView

_PRIVATE = re.compile(
    r"(?i)authorization|bearer |secret|password|api[_-]?key|credential|object_key|access_token"
)


def size(value):
    return len(
        json.dumps(
            value, ensure_ascii=False, separators=(",", ":"), allow_nan=False
        ).encode()
    )


class SynapseWebCardCodec(CardCodecPlugin):
    codec_id = "synapse_web"
    display_name = "Web"
    supports_in_place_update = True

    def build(self, view, buttons):
        payload = view.model_dump(mode="json", by_alias=True, exclude_none=True)
        if "buttons" in payload:
            payload["buttons"] = buttons
        return payload

    def encode(self, view, *, binding_meta=None, options=None):
        limit = min(
            self.max_payload_bytes,
            (options or {}).get("max_bytes", self.max_payload_bytes),
        )
        if view.v != 2 or _PRIVATE.search(view.model_dump_json()):
            raise ValueError("unsafe card")
        buttons = []
        if getattr(view, "state", None) == "pending" and (
            not view.expire_at or view.expire_at > int(time.time())
        ):
            for b in view.buttons:
                if b.enabled and b.action.type in (
                    "confirm",
                    "cancel",
                    "detail",
                    "submit",
                    "open_panel",
                ):
                    buttons.append(
                        {
                            "id": b.id,
                            "text": b.text,
                            "style": b.style,
                            "value": {
                                "v": 2,
                                "button_id": b.id,
                                "action": b.action.type,
                            },
                        }
                    )
        if len({b["id"] for b in buttons}) != len(buttons):
            raise ValueError("duplicate buttons")
        payload = self.build(view, buttons)
        if (
            size(payload) > limit
            or len(buttons) > 5
            or len(payload.get("elements", [])) > 30
        ):
            if isinstance(view, PlanCardView) and (view.preview_note or view.layout):
                payload = self.build(
                    view.model_copy(update={"preview_note": "", "layout": None}),
                    buttons,
                )
        fallback = "内容较长，请在已登录的原会话中查看详情并核对状态。"
        if (
            size(payload) > limit
            or len(buttons) > 5
            or len(payload.get("elements", [])) > 30
        ):
            return EncodedCard(
                codec_id=self.codec_id, payload={}, fallback_text=fallback
            )
        return EncodedCard(
            codec_id=self.codec_id,
            payload=payload,
            byte_size=size(payload),
            fallback_text=view.title + " · 请在原会话核对详情。",
            supports_in_place_update=self.supports_in_place_update,
        )

    def encode_terminal_state(
        self, view, *, original_message_id, supports_update, options=None
    ):
        if view.state == "pending":
            raise ValueError("terminal state required")
        encoded = self.encode(view, options=options)
        if (
            original_message_id
            and supports_update
            and self.supports_in_place_update
            and encoded.payload
        ):
            return "update", encoded, ""
        return "new_card", encoded, "以下为最新结果，原卡片已失效。"

    def decode_action(self, raw_payload, *, ref, sender_id, chat_id, event_message_id):
        try:
            value = raw_payload["value"]
            if value["v"] != 2 or not all(
                (
                    sender_id,
                    chat_id,
                    event_message_id,
                    raw_payload["message_id"],
                    value["button_id"],
                )
            ):
                return None
            return CardActionEvent(
                tenant_id=ref.tenant_id,
                workspace_id=ref.workspace_id,
                channel_id=ref.channel_id,
                external_bot_id=ref.external_bot_id,
                codec_id=self.codec_id,
                action=value["action"],
                card_message_id=raw_payload["message_id"],
                button_id=value["button_id"],
                event_message_id=event_message_id,
                sender_id=sender_id,
                chat_id=chat_id,
                inputs=raw_payload.get("inputs", {}),
            )
        except (ValidationError, KeyError, TypeError, ValueError):
            return None


class FeishuCardCodec(SynapseWebCardCodec):
    codec_id = "feishu"
    display_name = "飞书"

    def build(self, view, buttons):
        def plain(text):
            return {"tag": "plain_text", "content": text}

        elements = []
        for key in (
            "state",
            "expire_at",
            "lines",
            "facts",
            "summary",
            "preview_items",
            "result",
            "sections",
            "fields",
        ):
            value = getattr(view, key, None)
            if value:
                content = (
                    value
                    if isinstance(value, str)
                    else json.dumps(value, ensure_ascii=False)
                )
                if key == "expire_at":
                    content = time.strftime(
                        "有效期至 %Y-%m-%d %H:%M UTC", time.gmtime(value)
                    )
                elements.append({"tag": "div", "text": plain(content)})
        if getattr(view, "inputs", None):
            elements.append(
                {"tag": "div", "text": plain("请在已登录的原会话填写表单。")}
            )
            buttons = []
        if buttons:
            elements.append(
                {
                    "tag": "action",
                    "actions": [
                        {
                            "tag": "button",
                            "text": plain(b["text"]),
                            "type": b["style"]
                            if b["style"] in ("primary", "danger")
                            else "default",
                            "value": b["value"],
                        }
                        for b in buttons
                    ],
                }
            )
        return {
            "config": {"wide_screen_mode": True},
            "header": {"title": plain(view.title)},
            "elements": elements,
        }
