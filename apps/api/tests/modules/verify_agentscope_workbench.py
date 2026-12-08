import argparse
import json
import logging
import os
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path

import httpx

logger = logging.getLogger(__name__)


def check(response, expected):
    if response.status_code != expected:
        raise AssertionError(
            (
                response.request.method,
                response.request.url.path,
                response.status_code,
                response.text[:400],
            )
        )
    return response.json() if response.content else None


def login(client):
    if token := os.environ.get("AGENT_TEST_TOKEN"):
        return token
    return check(
        client.post(
            "/login/access-token",
            data={
                "username": os.environ["FIRST_SUPERUSER"],
                "password": os.environ["FIRST_SUPERUSER_PASSWORD"],
            },
        ),
        200,
    )["access_token"]


def participant(name, instructions, *, human_confirmation=False):
    return {
        "name": name,
        "instructions": instructions,
        "human_confirmation": human_confirmation,
    }


def workflows():
    yield (
        "team",
        {
            "leader": participant(
                "Coordinator",
                "Assign the calculation to the analyst and report the result.",
            ),
            "members": [
                participant("Analyst", "Calculate the result for the coordinator.")
            ],
        },
    )
    yield (
        "goal",
        {
            "executor": participant("Writer", "Prepare and revise a report."),
            "verifier": participant("Reviewer", "Accept only the revised report."),
            "max_attempts": 3,
        },
    )
    yield (
        "sop",
        {
            "steps": [
                {
                    "title": "Prepare",
                    "instructions": "Ask for confirmation and prepare the handover.",
                    "executor": participant(
                        "Preparer",
                        "Use RequestHumanConfirmation before handing over.",
                        human_confirmation=True,
                    ),
                },
                {
                    "title": "Consolidate",
                    "instructions": "Check information from the prior step.",
                    "executor": participant(
                        "Finisher", "Read the handover and write the outcome."
                    ),
                    "verifier": participant("Auditor", "Validate the handover"),
                },
            ],
        },
    )


def wait_run(client, run_id, wanted):
    deadline = time.monotonic() + 90
    while time.monotonic() < deadline:
        row = check(client.get(f"/ai/runs/{run_id}"), 200)
        if row["status"] == wanted:
            return row
        if row["status"] in {"failed", "cancelled", "awaiting", "completed"}:
            raise AssertionError((wanted, row))
        time.sleep(0.3)
    raise AssertionError(f"{run_id} did not reach {wanted}")


def events(client, run_id, cursor=0):
    result = client.get(
        f"/ai/runs/{run_id}/events", headers={"Last-Event-ID": str(cursor)}
    )
    assert result.status_code == 200
    return [
        json.loads(line[6:])
        for line in result.text.splitlines()
        if line.startswith("data: ")
    ]


def verify_conversation(client, resources):
    definition = check(
        client.post(
            "/ai/workflows",
            json={
                "title": "[Agent QA] conversation",
                "model_route": resources["slug"],
                "workflow": {
                    "kind": "chat",
                    "agent": participant(
                        "Assistant", "Use earlier messages when needed."
                    ),
                },
            },
        ),
        201,
    )
    resources["workflows"].append(definition["id"])
    create_body = {"title": "[Agent QA] session", "definition_id": definition["id"]}
    session = check(client.post("/ai/sessions", json=create_body), 201)
    other = check(client.post("/ai/sessions", json=create_body), 201)
    path = f"/ai/sessions/{session['id']}"
    other_path = f"/ai/sessions/{other['id']}"
    try:
        listing = check(client.get("/ai/workflows", params={"kind": "chat"}), 200)
        assert definition["id"] in {item["id"] for item in listing["items"]}
        assert all(item["workflow"]["kind"] == "chat" for item in listing["items"])
        for turn_path, message, text in (
            (path, "Remember marker ALPHA_42", "CHAT_OK"),
            (path, "Recall the marker", "CONTEXT_OK"),
            (other_path, "Recall the marker", "CONTEXT_MISSING"),
        ):
            body = {
                "message": message,
                "request_id": str(uuid.uuid4()),
                "gateway_key": resources["raw_key"],
            }
            row = check(client.post(f"{turn_path}/turns", json=body), 202)
            assert (
                check(client.post(f"{turn_path}/turns", json=body), 202)["id"]
                == row["id"]
            )
            result = wait_run(client, row["id"], "completed")
            assert result["result"]["text"] == text, result
            assert len(events(client, row["id"])) >= 3
        result = check(client.patch(path, json={"title": "[Agent QA] renamed"}), 200)
        assert result["title"] == "[Agent QA] renamed"
        assert check(client.get(path), 200)["title"] == result["title"]
        turns = check(client.get(f"{path}/turns"), 200)
        assert [row["result"]["text"] for row in turns["items"]] == [
            "CONTEXT_OK",
            "CHAT_OK",
        ]
    finally:
        check(client.delete(path), 204)
        check(client.delete(other_path), 204)
    assert client.get(path).status_code == 404
    assert client.get(f"/ai/runs/{turns['items'][0]['id']}").status_code == 404
    logger.info(
        "Sessions retained two-turn history, isolated a separate session, and supported rename and cascading deletion"
    )
    return definition["id"]


def verify_workspace_pages(client, resources, definition_id):
    cleanups = []

    def create(path, payload, params=None):
        created = check(client.post(path, json=payload, params=params), 201)
        cleanups.append(f"{path}/{created['id']}")
        return created

    try:
        credential = create(
            "/ai/credentials",
            {
                "title": resources["slug"],
                "gateway_key": resources["raw_key"],
            },
        )
        assert resources["raw_key"] not in client.get("/ai/credentials").text
        invalid = client.post(
            "/ai/credentials",
            json={"title": "invalid", "gateway_key": "invalid-fixture-key"},
        )
        assert invalid.status_code == 422 and "invalid-fixture-key" not in invalid.text
        knowledge = create(
            "/ai/resources/knowledge",
            {"title": resources["slug"], "data": {"kind": "knowledge"}},
        )
        document = create(
            "/ai/resources/document",
            {
                "title": "[Agent QA] document",
                "data": {
                    "kind": "document",
                    "content": "RESOURCE_LOOKUP KNOWLEDGE_VALUE_17",
                },
            },
            {"parent_id": knowledge["id"]},
        )
        found = check(
            client.get(
                "/ai/resources/document",
                params={"parent_id": knowledge["id"], "query": "KNOWLEDGE_VALUE_17"},
            ),
            200,
        )
        assert [item["id"] for item in found["items"]] == [document["id"]]
        skill = create(
            "/ai/resources/skill",
            {
                "title": resources["slug"],
                "data": {"kind": "skill", "instructions": "SKILL_VALUE_23"},
            },
        )
        session = create(
            "/ai/sessions", {"title": resources["slug"], "definition_id": definition_id}
        )
        turn = check(
            client.post(
                f"/ai/sessions/{session['id']}/turns",
                json={
                    "message": "RESOURCE_LOOKUP",
                    "request_id": str(uuid.uuid4()),
                    "credential_id": credential["id"],
                    "knowledge_ids": [knowledge["id"]],
                    "skill_ids": [skill["id"]],
                },
            ),
            202,
        )
        assert (
            wait_run(client, turn["id"], "completed")["result"]["text"]
            == "RESOURCE_CONTEXT_OK"
        )

        voice = create(
            "/ai/resources/voice",
            {
                "title": resources["slug"],
                "data": {"kind": "voice", "voice": "default", "rate": 1.2},
            },
        )
        assert (
            check(client.get(f"/ai/resources/voice/{voice['id']}"), 200)["data"]["rate"]
            == 1.2
        )
        check(client.get("/ai/resources/mcp/catalog"), 200)
        channel = create(
            "/ai/resources/channel",
            {
                "title": resources["slug"],
                "data": {"kind": "channel", "platform": "discord", "destination": "QA"},
            },
        )
        endpoint = "https://discord.com/api/webhooks/123/qa-placeholder-only"
        endpoint_path = f"/ai/resources/channel/{channel['id']}/endpoint"
        assert (
            client.put(
                endpoint_path, json={"endpoint": "https://example.com/not-a-connector"}
            ).status_code
            == 422
        )
        check(client.put(endpoint_path, json={"endpoint": endpoint}), 204)
        result = client.get(f"/ai/resources/channel/{channel['id']}")
        assert check(result, 200)["endpoint_configured"] and endpoint not in result.text

        schedule_payload = {
            "title": resources["slug"],
            "definition_id": definition_id,
            "credential_id": credential["id"],
            "message": "Test scheduled run",
            "starts_at": datetime.now(UTC).isoformat(),
            "enabled": False,
        }
        schedule = create("/ai/schedules", schedule_payload)
        path = f"/ai/schedules/{schedule['id']}"
        manual = f"{path}/runs/{uuid.uuid4()}"
        started = check(client.post(manual), 202)
        assert check(client.post(manual), 202)["last_run_id"] == started["last_run_id"]
        wait_run(client, started["last_run_id"], "completed")
        check(client.put(path, json={**schedule_payload, "enabled": True}), 200)
        deadline = time.monotonic() + 55
        while time.monotonic() < deadline:
            rows = check(client.get("/ai/schedules", params={"page_size": 100}), 200)[
                "items"
            ]
            current = next(row for row in rows if row["id"] == schedule["id"])
            if current["last_run_id"] != started["last_run_id"]:
                assert not current["enabled"]
                wait_run(client, current["last_run_id"], "completed")
                break
            time.sleep(1)
        else:
            raise AssertionError("Schedule was not dispatched by the scheduler")
        logger.info(
            "Saved credential, document search, skill and knowledge context, voice and channel configuration, and scheduled execution passed"
        )
    finally:
        for path in reversed(cleanups):
            response = client.delete(path)
            if response.status_code != 204:
                logger.warning(
                    "Cleanup %s returned HTTP %s", path, response.status_code
                )


def main():
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", required=True)
    parser.add_argument("--provider-url", required=True)
    parser.add_argument("--checkpoint-file")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--keep", action="store_true")
    parser.add_argument("--sessions", action="store_true")
    parser.add_argument("--pages", action="store_true")
    args = parser.parse_args()
    client = httpx.Client(base_url=f"{args.url.rstrip('/')}/api/v1", timeout=25)
    token = login(client)
    client.headers["Authorization"] = f"Bearer {token}"
    workspace = next(
        row
        for row in check(client.get("/workspaces"), 200)["items"]
        if row["is_default"]
    )
    client.headers["X-Workspace-ID"] = workspace["id"]
    assert check(client.get("/ai/workflows"), 200)["total"] >= 0

    if args.resume:
        resources = json.loads(Path(args.checkpoint_file).read_text(encoding="utf-8"))
    else:
        slug = f"agent-smoke-{uuid.uuid4().hex[:8]}"
        resources = {"workflows": [], "runs": {}, "slug": slug}
    keep = args.keep
    try:
        if not args.resume:
            provider = check(
                client.post(
                    "/gateway/providers",
                    json={
                        "name": slug,
                        "slug": slug,
                        "vendor": "agent-fixture",
                        "protocol": "openai_compatible",
                        "base_url": args.provider_url,
                        "api_key": "fixture-only",
                        "models": ["scope-fixture"],
                    },
                ),
                201,
            )
            resources["provider"] = provider["id"]
            group = check(
                client.post(
                    "/gateway/groups",
                    json={
                        "name": slug,
                        "slug": slug,
                        "members": [
                            {"provider_id": provider["id"], "model_id": "scope-fixture"}
                        ],
                    },
                ),
                201,
            )
            resources["group"] = group["id"]
            key = check(
                client.post(
                    "/gateway/keys",
                    json={
                        "name": slug,
                        "workspace_id": workspace["id"],
                        "allowed_groups": [slug],
                    },
                ),
                201,
            )
            resources.update(key=key["id"], raw_key=key["raw_key"])
            definition_payload = {"model_route": slug}
            for kind, definition in workflows():
                spec = {
                    **definition_payload,
                    "title": f"[Agent QA] {kind}",
                    "workflow": {"kind": kind, **definition},
                }
                workflow = check(client.post("/ai/workflows", json=spec), 201)
                resources["workflows"].append(workflow["id"])
                payload = {
                    "definition_id": workflow["id"],
                    "request_id": str(uuid.uuid4()),
                    "message": f"Test {kind}",
                    "gateway_key": key["raw_key"],
                }
                run = check(client.post("/ai/runs", json=payload), 202)
                resources["runs"][kind] = run["id"]
                assert (
                    check(client.post("/ai/runs", json=payload), 202)["id"] == run["id"]
                )
                invalid = client.post("/ai/runs", json={"gateway_key": key["raw_key"]})
                assert invalid.status_code == 422 and key["raw_key"] not in invalid.text

            team_id, goal_id, sop_id = (
                resources["runs"][kind] for kind in ("team", "goal", "sop")
            )
            assert (
                wait_run(client, team_id, "completed")["result"]["text"]
                == "TEAM_OK with MEMBER_FIVE"
            )
            team_events = events(client, team_id)
            assert any(event["kind"] == "team_assignment" for event in team_events)
            cursor = team_events[1]["sequence"]
            assert events(client, team_id, cursor) == team_events[2:]
            logger.info(
                "TeamPipeline assigned to a member, gathered its answer and replayed SSE"
            )
            goal = wait_run(client, goal_id, "completed")
            assert [row["result"] for row in goal["result"]["verdicts"]] == [
                "fail",
                "pass",
            ]
            assert goal["result"]["report"] == "REVISED_REPORT"
            logger.info("GoalPipeline failed the first review, revised and passed")
            parked = wait_run(client, sop_id, "awaiting")
            assert len(parked["pending"]) == 1
            logger.info("SOP parked for confirmation; checkpoint persisted")
            if args.checkpoint_file:
                Path(args.checkpoint_file).write_text(
                    json.dumps(resources), encoding="utf-8"
                )
                keep = True
                return
        sop_id = resources["runs"]["sop"]
        parked = wait_run(client, sop_id, "awaiting")
        pending = parked["pending"][0]
        payload = {
            "reply_id": pending["reply_id"],
            "decisions": {call["id"]: True for call in pending["calls"]},
            "gateway_key": resources["raw_key"],
        }
        check(client.post(f"/ai/runs/{sop_id}/confirm", json=payload), 202)
        assert (
            client.post(f"/ai/runs/{sop_id}/confirm", json=payload).status_code == 409
        )
        result = wait_run(client, sop_id, "completed")["result"]
        assert [(step["status"], step["handover"]) for step in result["steps"]] == [
            ("completed", "FIRST_HANDOVER"),
            ("completed", "SOP_OK"),
        ]
        assert result["steps"][-1]["verdicts"][0]["passed"] is True
        logger.info(
            "SOP resumed, passed the first output to the second step, and accepted the final result"
        )
        if args.sessions or args.pages:
            definition_id = verify_conversation(client, resources)
        if args.pages:
            verify_workspace_pages(client, resources, definition_id)
    finally:
        if not keep:
            for definition_id in resources["workflows"]:
                client.delete(f"/ai/workflows/{definition_id}")
            for name, path in (
                ("key", "keys"),
                ("group", "groups"),
                ("provider", "providers"),
            ):
                if resource_id := resources.get(name):
                    check(client.delete(f"/gateway/{path}/{resource_id}"), 200)
            if args.resume:
                Path(args.checkpoint_file).unlink(missing_ok=True)
        client.close()


if __name__ == "__main__":
    main()
