import json
from datetime import datetime, timedelta

import httpx
import pytest

from app.platform.infra import supervision_router as routes


@pytest.mark.parametrize(
    "path,expected",
    [
        ("biz/agent/teable/my/stats", True),
        ("user/contacts/entries", True),
        ("file/upload", True),
        ("biz/agent/teable/my/../admin", False),
        ("biz/agent/teable/my\\..\\admin", False),
        ("admin/users", False),
    ],
)
def test_validate_path(path: str, expected: bool) -> None:
    assert routes._validate_path(path) is expected


def test_strip_body_user_id_removes_spoofed_identity() -> None:
    body = json.dumps({"user_id": "forged", "record_id": "rec-1"}).encode()

    stripped = routes._strip_body_user_id(body, "application/json")

    assert json.loads(stripped) == {"record_id": "rec-1"}


def test_strip_body_user_id_leaves_multipart_untouched() -> None:
    body = b"multipart-body"

    assert (
        routes._strip_body_user_id(body, "multipart/form-data; boundary=x") == body
    )


def test_task_stats_fallback_detects_missing_source_field() -> None:
    response = httpx.Response(
        200,
        json={
            "code": "AGENT_HTTP_404",
            "message": "Teable 主表缺少统计字段: 事项状态",
        },
    )

    assert routes._needs_task_stats_fallback(response) is True


def test_task_stats_fallback_ignores_successful_response() -> None:
    response = httpx.Response(200, json={"code": "0", "data": {}})

    assert routes._needs_task_stats_fallback(response) is False


def test_task_stats_derives_item_status_and_progress() -> None:
    today = datetime.now(routes.SUPERVISION_TIMEZONE).date()
    tasks_payload = {
        "data": {
            "total": 3,
            "rows": [
                {"item_status": "正常", "completion_status": "已办结"},
                {
                    "item_status": None,
                    "deadline": (today - timedelta(days=1)).isoformat(),
                    "completion_status": "未办结",
                },
                {
                    "item_status": None,
                    "deadline": (today + timedelta(days=3)).isoformat(),
                    "completion_status": None,
                },
            ],
        }
    }
    batches_payload = {
        "data": {
            "batches": [
                {
                    "records": [
                        {"fields": {"progress": "推进中"}},
                        {"fields": {"progress": "已滞后"}},
                        {"fields": {"progress": "已滞后"}},
                    ]
                }
            ]
        }
    }

    stats = routes._task_stats_from_payloads(tasks_payload, batches_payload)

    assert stats["total_tasks"] == 3
    assert stats["unfinished_count"] == 2
    assert stats["breakdowns"]["item_status"] == [
        {"value": "正常", "count": 1},
        {"value": "风险", "count": 1},
        {"value": "逾期", "count": 1},
    ]
    assert stats["breakdowns"]["progress"] == [
        {"value": "推进中", "count": 1},
        {"value": "已落实", "count": 0},
        {"value": "已滞后", "count": 2},
    ]
