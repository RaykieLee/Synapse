import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from uuid import uuid4


def complete(payload):
    messages = payload["messages"]
    context = json.dumps(messages, ensure_ascii=False)
    system = json.dumps(messages[0]["content"], ensure_ascii=False)
    functions = {
        tool["function"]["name"]: tool["function"]["parameters"]
        for tool in payload.get("tools", [])
    }
    tool_reply = any(message["role"] == "tool" for message in messages)
    if "TeamAssign" in functions and not tool_reply:
        return "TeamAssign", {
            "member": "member_1",
            "prompt": "Calculate two plus three and return MEMBER_FIVE",
        }
    if "TeamAssign" in functions:
        return (
            None,
            "TEAM_OK with MEMBER_FIVE"
            if "MEMBER_FIVE" in context
            else "TEAM_INCOMPLETE",
        )
    if "RequestHumanConfirmation" in functions and not tool_reply:
        return "RequestHumanConfirmation", {"prompt": "Approve the test handover?"}
    if "GenerateStructuredOutput" in functions:
        properties = functions["GenerateStructuredOutput"].get("properties", {})
        if "report" in properties:
            value = {
                "report": "REVISED_REPORT"
                if "REVISE_REPORT" in context
                else "FIRST_REPORT"
            }
        elif "result" in properties:
            revised = "REVISED_REPORT" in context
            value = {
                "result": "pass" if revised else "fail",
                "message": "OK" if revised else "REVISE_REPORT",
            }
        elif "handover" in properties:
            value = {
                "handover": "FIRST_HANDOVER"
                if "Preparer" in system
                else ("SOP_OK" if "FIRST_HANDOVER" in context else "MISSING_HANDOVER")
            }
        else:
            value = {"passed": "SOP_OK" in context, "message": "Handover validated"}
        return "GenerateStructuredOutput", value
    if any(
        "Recall the marker" in json.dumps(message["content"])
        for message in messages
        if message["role"] == "user"
    ):
        return None, "CONTEXT_OK" if any(
            "Remember marker ALPHA_42" in json.dumps(message["content"])
            for message in messages
            if message["role"] == "user"
        ) and "CHAT_OK" in context else "CONTEXT_MISSING"
    if "RESOURCE_LOOKUP" in context:
        return None, (
            "RESOURCE_CONTEXT_OK"
            if "KNOWLEDGE_VALUE_17" in context and "SKILL_VALUE_23" in system
            else "RESOURCE_CONTEXT_MISSING"
        )
    return None, "MEMBER_FIVE" if "Analyst" in system else "CHAT_OK"


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        tool, value = complete(payload)
        model = payload["model"]
        common = {
            "id": f"chatcmpl-{uuid4().hex}",
            "model": model,
            "created": 1700000000,
        }
        message = {"role": "assistant", "content": value if tool is None else None}
        if tool is not None:
            message["tool_calls"] = [
                {
                    "index": 0,
                    "id": f"call_{uuid4().hex}",
                    "type": "function",
                    "function": {
                        "name": tool,
                        "arguments": json.dumps(value),
                    },
                }
            ]
        finish_reason = "tool_calls" if tool else "stop"
        usage = {"prompt_tokens": 10, "completion_tokens": 10, "total_tokens": 20}
        if payload.get("stream"):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            common["object"] = "chat.completion.chunk"
            chunks = [
                {
                    **common,
                    "choices": [{"index": 0, "delta": message, "finish_reason": None}],
                },
                {
                    **common,
                    "choices": [
                        {"index": 0, "delta": {}, "finish_reason": finish_reason}
                    ],
                },
                {**common, "choices": [], "usage": usage},
            ]
            for chunk in chunks:
                self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
            self.wfile.write(b"data: [DONE]\n\n")
        else:
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(
                json.dumps(
                    {
                        **common,
                        "object": "chat.completion",
                        "usage": usage,
                        "choices": [
                            {
                                "index": 0,
                                "message": message,
                                "finish_reason": finish_reason,
                            }
                        ],
                    }
                ).encode()
            )


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 8891), Handler).serve_forever()
