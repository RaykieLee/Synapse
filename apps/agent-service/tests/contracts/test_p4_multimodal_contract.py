import base64

import pytest
from agentscope.app._router import _asr, _session, _tts_model, _voice_profile
from agentscope.app._router._schema._chat import ChatRequest
from agentscope.app._router._schema._schedule import CreateScheduleRequest
from agentscope.message import Base64Source, DataBlock, Msg, URLSource
from extensions.chat_media import IMAGE_BYTES, validate_chat_media

PNG = base64.b64encode(b"\x89PNG\r\n\x1a\nfixture").decode()


def block(name="fixture.png", mime="image/png", data=PNG):
    return {
        "type": "data",
        "name": name,
        "source": {"type": "base64", "media_type": mime, "data": data},
    }


def payload(*blocks):
    return {
        "agent_id": "agent-1",
        "session_id": "session-1",
        "input": {
            "role": "user",
            "name": "Test",
            "content": [{"type": "text", "text": "Describe this"}, *blocks],
        },
    }


def test_native_data_block_contract():
    body = payload(block())
    validate_chat_media(body)
    parsed = ChatRequest.model_validate(body)
    assert isinstance(parsed.input, Msg)
    image = parsed.input.content[1]
    assert isinstance(image, DataBlock)
    assert image.name == "fixture.png"
    assert isinstance(image.source, Base64Source) and image.source.data == PNG
    remote = DataBlock.model_validate(
        {
            "source": {
                "type": "url",
                "media_type": "image/png",
                "url": "https://example.com/file.png",
            }
        }
    )
    assert isinstance(remote.source, URLSource)


@pytest.mark.parametrize(
    "blocks",
    [
        [block("fixture.jpg")],
        [block(data=base64.b64encode(b"incorrect bytes").decode())],
        [block(data="not base64")],
        [
            block(
                data=base64.b64encode(
                    b"\x89PNG\r\n\x1a\n" + b"x" * IMAGE_BYTES
                ).decode()
            )
        ],
        [block()] * 5,
        [
            {
                "type": "data",
                "name": "file.png",
                "source": {
                    "type": "url",
                    "media_type": "image/png",
                    "url": "https://example.com/private",
                },
            }
        ],
    ],
)
def test_runtime_rejects_untrusted_media(blocks):
    with pytest.raises(ValueError):
        validate_chat_media(payload(*blocks))


def test_native_audio_and_scheduler_surface():
    def paths(router):
        return {route.path for route in router.routes}

    assert "/tts-model/" in paths(_tts_model.tts_model_router)
    assert "/voice-profile/" in paths(_voice_profile.voice_profile_router)
    assert "/asr/transcriptions" in paths(_asr.asr_router)
    assert "/sessions/{session_id}/inputs/{message_id}/result" in paths(
        _session.session_router
    )
    assert "finished_reason" in Msg.model_fields
    fields = CreateScheduleRequest.model_fields
    assert fields["cron_expression"].is_required()
    assert fields["timezone"].default == "UTC"
    assert fields["stateful"].default is False
