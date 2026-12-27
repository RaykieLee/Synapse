import ast
from pathlib import Path


def test_api_is_independent_of_sdk():
    for path in (Path(__file__).parents[2] / "app/modules/agentscope").rglob("*.py"):
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8-sig"))):
            if isinstance(node, ast.ImportFrom):
                assert (node.module or "").split(".")[0] != "agentscope", path
            if isinstance(node, ast.Import):
                assert all(
                    item.name.split(".")[0] != "agentscope" for item in node.names
                ), path
            if isinstance(node, ast.Call) and getattr(
                node.func, "id", getattr(node.func, "attr", "")
            ) in {"__import__", "import_module"}:
                assert (
                    node.args
                    and isinstance(node.args[0], ast.Constant)
                    and node.args[0].value.split(".")[0] != "agentscope"
                ), path
