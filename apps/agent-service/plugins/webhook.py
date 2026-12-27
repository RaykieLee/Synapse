"""Stateless webhook SPI for the built-in channel adapters."""

from pydantic import BaseModel

from extensions import im_platforms
from plugins.cards import FeishuCardCodec
from plugins.channels import (
    ChannelCapabilities,
    DeliveryReceipt,
    IMChannelPlugin,
    NormalizedInboundEvent,
)


def plain(values):
    return {name: secret.get_secret_value() for name, secret in values.items()}


class Webhook(IMChannelPlugin):
    credentials_schema = BaseModel
    config_schema = BaseModel

    def __init__(self, platform):
        self.platform = platform
        self.plugin_id = "builtin.im." + platform
        self.display_name = platform
        self.capabilities = ChannelCapabilities(
            transport_mode="webhook",
            thread_routing=True,
            default_card_codec="feishu" if platform == "feishu" else "synapse_web",
        )

    async def probe_connection(self, credentials, channel_config):
        await im_platforms.health(self.platform, plain(credentials))
        return True

    def verify_webhook(self, raw_body, headers, credentials, channel_config):
        verified = im_platforms.verify(
            self.platform, raw_body, headers, plain(credentials)
        )
        data = verified.event.model_dump() if verified.event else {}
        group = data.pop("group", False)
        return NormalizedInboundEvent(
            kind=verified.kind,
            raw_card_action=verified.card_action,
            acknowledgement=verified.acknowledgement,
            is_group=group,
            chat_base_id=data.get("chat_id", ""),
            **data,
        )

    async def deliver(self, envelope, credentials, channel_config, *, host=None):
        event = channel_config["reply_event"]
        if envelope.chat_id != event.chat_id or envelope.kind not in ("text", "card"):
            return DeliveryReceipt(ok=False, error_code="unsupported_target")
        scope = f"{envelope.tenant_id}/{envelope.workspace_id}/{envelope.channel_id}"
        card = None
        text = envelope.payload["text"]
        if envelope.kind == "card":
            if self.platform != "feishu":
                raise ValueError("unsupported card transport")
            encoded = FeishuCardCodec().encode(channel_config["view"])
            card = encoded.payload
            if not card:
                text = encoded.fallback_text
        message = await im_platforms.deliver(
            self.platform,
            plain(credentials),
            event,
            text,
            scope,
            card=card,
            mode=channel_config.get("mode", "reply"),
        )
        return DeliveryReceipt(
            ok=True, external_message_id=message if card and message else ""
        )


WEBHOOKS = {name: Webhook(name) for name in im_platforms.ORIGINS}
