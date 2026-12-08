import argparse
import json
import logging
import os
import time
import uuid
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


def main():
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", required=True)
    parser.add_argument("--provider-url", required=True)
    parser.add_argument("--checkpoint-file")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--keep", action="store_true")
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
