"""Pins the native AgentScope 2.0.13 surface Synapse integrates with.

These tests import the real installed ``agentscope`` package so that a
future upgrade that changes HITL events, AskUser metadata, chat queue or
background-task routes fails loudly before it reaches the Synapse adapter.
"""

from __future__ import annotations

import importlib.metadata

import os
import pytest

agentscope = pytest.importorskip("agentscope")


def test_installed_version_is_pinned() -> None:
    assert importlib.metadata.version("agentscope") == os.environ.get(
        "SYNAPSE_EXPECTED_SDK", "2.0.13"
    )


def test_user_confirm_result_event_schema() -> None:
    from agentscope.event import UserConfirmResultEvent

    schema = UserConfirmResultEvent.model_json_schema()
    assert schema["required"] == ["reply_id", "confirm_results"]
    assert schema["properties"]["type"]["const"] == "USER_CONFIRM_RESULT"
    confirm_result = schema["$defs"]["ConfirmResult"]
    assert confirm_result["required"] == ["confirmed", "tool_call"]
    assert "rules" in confirm_result["properties"]
    tool_call = schema["$defs"]["ToolCallBlock"]
    for field in ("id", "name", "input", "suggested_rules", "state"):
        assert field in tool_call["properties"]

    event = UserConfirmResultEvent.model_validate(
        {
            "type": "USER_CONFIRM_RESULT",
            "reply_id": "reply-1",
            "confirm_results": [
                {
                    "confirmed": True,
                    "tool_call": {
                        "type": "tool_call",
                        "id": "call-1",
                        "name": "bash",
                        "input": '{"cmd":"ls"}',
                        "state": "asking",
                    },
                }
            ],
        }
    )
    dumped = event.model_dump()
    assert dumped["type"] == "USER_CONFIRM_RESULT"
    assert dumped["confirm_results"][0]["tool_call"]["id"] == "call-1"


def test_external_execution_result_event_schema() -> None:
    from agentscope.event import ExternalExecutionResultEvent

    schema = ExternalExecutionResultEvent.model_json_schema()
    assert schema["required"] == ["reply_id", "execution_results"]
    assert schema["properties"]["type"]["const"] == "EXTERNAL_EXECUTION_RESULT"
    result = schema["$defs"]["ToolResultBlock"]
    assert result["required"] == ["id", "name", "output"]
    assert "metadata" in result["properties"]
    assert schema["$defs"]["ToolResultState"]["enum"] == [
        "success",
        "error",
        "interrupted",
        "denied",
        "running",
    ]


def test_require_events_carry_reply_id_and_tool_calls() -> None:
    from agentscope.event import (
        RequireExternalExecutionEvent,
        RequireUserConfirmEvent,
    )

    for cls, event_type in (
        (RequireUserConfirmEvent, "REQUIRE_USER_CONFIRM"),
        (RequireExternalExecutionEvent, "REQUIRE_EXTERNAL_EXECUTION"),
    ):
        schema = cls.model_json_schema()
        assert schema["required"] == ["reply_id", "tool_calls"]
        assert schema["properties"]["type"]["const"] == event_type


def test_ask_user_metadata_contract() -> None:
    from agentscope.tool import AskUser, AskUserMetadata, AskUserParams

    assert AskUser.name == "AskUser"
    assert AskUser.is_external_tool is True
    metadata_schema = AskUserMetadata.model_json_schema()
    assert metadata_schema["required"] == ["answers"]
    answer = metadata_schema["$defs"]["AskUserAnswer"]
    assert answer["required"] == ["question"]
    assert set(answer["properties"]) == {"question", "selected", "other"}

    params_schema = AskUserParams.model_json_schema()
    question = params_schema["$defs"]["_Question"]
    assert question["required"] == ["question", "header", "options"]
    assert question["properties"]["options"]["minItems"] == 2
    assert question["properties"]["options"]["maxItems"] == 4

    validated = AskUserMetadata.model_validate(
        {
            "answers": [
                {
                    "question": "Which approach?",
                    "selected": ["Option A"],
                    "other": None,
                }
            ]
        }
    )
    assert validated.answers[0].selected == ["Option A"]


def test_chat_request_accepts_native_resume_and_client_builtin_tools() -> None:
    from agentscope.app._router._schema._chat import ChatRequest

    request = ChatRequest.model_validate(
        {
            "agent_id": "agent-1",
            "session_id": "session-1",
            "input": None,
            "client_builtin_tools": ["AskUser"],
        }
    )
    assert request.client_builtin_tools == ["AskUser"]


def test_chat_queue_and_background_task_routes_exist() -> None:
    from agentscope.app._router import (
        _background_task,
        _chat,
        _session,
    )

    def group_routes(router) -> dict[str, set[str]]:
        grouped: dict[str, set[str]] = {}
        for route in router.routes:
            grouped.setdefault(route.path, set()).update(route.methods or [])
        return grouped

    chat_routes = group_routes(_chat.chat_router)
    assert chat_routes["/chat/queue"] == {"GET"}
    assert chat_routes["/chat/queue/order"] == {"PATCH"}
    assert chat_routes["/chat/queue/{item_id}"] == {"DELETE", "PATCH"}
    assert chat_routes["/chat/queue/{item_id}/steer"] == {"POST"}
    assert chat_routes["/chat/"] == {"POST"}

    bg_routes = group_routes(_background_task.background_task_router)
    # 2.0.13 exposes read-only observability only: list + detail.
    assert bg_routes == {
        "/background-tasks": {"GET"},
        "/background-tasks/{task_id}": {"GET"},
    }

    session_routes = group_routes(_session.session_router)
    assert "GET" in session_routes["/sessions/{session_id}/stream"]
    assert "POST" in session_routes["/sessions/{session_id}/interrupt"]
    # Native HITL has no per-approval endpoint; resume goes via POST /chat/.
    assert not any(
        path.startswith("/sessions/{session_id}/approvals") for path in session_routes
    )


def test_background_task_info_schema_is_read_only_observability() -> None:
    from agentscope.app._manager._background_task_manager import TaskStatus
    from agentscope.app._router._schema._background_task import (
        BackgroundTaskInfo,
    )

    fields = set(BackgroundTaskInfo.model_json_schema()["properties"])
    assert fields == {
        "task_id",
        "session_id",
        "agent_id",
        "tool_name",
        "summary",
        "status",
        "started_at",
        "execution_started_at",
        "completed_at",
        "error_summary",
    }
    assert {status.value for status in TaskStatus} == {
        "running",
        "completed",
        "failed",
        "cancelled",
    }
