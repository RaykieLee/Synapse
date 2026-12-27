import time

import pytest

from plugins.cards import FeishuCardCodec, SynapseWebCardCodec
from plugins.channels import DetailCardView, FormCardView, PlanCardView


@pytest.mark.parametrize("codec", [SynapseWebCardCodec(), FeishuCardCodec()])
def test_bounded_cards(codec):
    view = PlanCardView(
        planId="demo",
        state="pending",
        expireAt=int(time.time()) + 600,
        owner={"userId": "a"},
        title="中文 / English",
        lines=["target: 青山"],
        buttons=[
            {
                "text": "确认",
                "id": "confirm",
                "action": {"type": "confirm", "tool": "private_tool"},
            }
        ],
    )
    result = codec.encode(view)
    assert result.byte_size > 100 and "private_tool" not in str(result.payload)
    assert (
        codec.encode(view, options={"max_bytes": result.byte_size}).payload
        == result.payload
    )
    over = codec.encode(view, options={"max_bytes": result.byte_size - 1})
    assert (
        not over.payload and over.fallback_text and "confirm" not in over.fallback_text
    )
    assert not codec.encode(view.model_copy(update={"lines": ["中" * 12000]})).payload
    with pytest.raises(ValueError):
        codec.encode(
            view.model_copy(update={"lines": ["Authorization: Bearer sample"]})
        )
    end = view.model_copy(update={"state": "done"})
    mode, terminal, lead = codec.encode_terminal_state(
        end, original_message_id="message", supports_update=False
    )
    assert mode == "new_card" and lead and "confirm" not in str(terminal.payload)
    assert codec.encode(DetailCardView(title="详情", requestId="q")).payload
    assert codec.encode(FormCardView(title="表单")).payload
