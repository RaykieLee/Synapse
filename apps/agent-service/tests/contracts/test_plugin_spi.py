import ast
import inspect
from pathlib import Path

import pytest
import yaml

from plugins.channels import IMChannelPlugin
from plugins.manifest import PluginManifest, parse_manifest
from plugins.spi import PluginBase, PluginHealthStatus

ROOT = Path(__file__).resolve().parents[2]
SAMPLES = ROOT / "tests/plugin_manifests"


@pytest.mark.parametrize(
    "file", sorted(SAMPLES.glob("*.yaml")), ids=lambda file: file.stem
)
def test_samples(file):
    parsed = parse_manifest(file.read_bytes())
    assert PluginManifest.model_validate_json(parsed.model_dump_json()) == parsed
    assert parsed.preview(set())["display_name"] == parsed.display_name
    assert PluginManifest.model_json_schema()["additionalProperties"] is False


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("version", "latest"),
        ("entrypoint.module", "../setup"),
        ("compatibility.agentscope", ">=99"),
        ("compatibility.python", "bad"),
        ("compatibility.synapse_plugin_api", "==2"),
        ("permissions.mcp_proxy.allow_stdio", True),
        ("artifact.sha256", "bogus"),
        ("permissions.unexpected", "hidden-credential"),
    ],
)
def test_invalid_fields_are_located_without_echo(field, value):
    data = yaml.safe_load((SAMPLES / "acme.structured-decision-v2.yaml").read_bytes())
    section, _, key = field.rpartition(".")
    target = data
    for part in section.split(".") if section else []:
        target = target[part]
    target[key] = value
    with pytest.raises(ValueError) as failure:
        parse_manifest(yaml.safe_dump(data).encode())
    assert "plugin.yaml" in str(failure.value)
    assert field in str(failure.value)
    assert "hidden-credential" not in str(failure.value)


def test_no_duplicate_keys_or_aliases():
    for extra in [b"\nid: conflicting\n", b"\nx: &a [*a]\n"]:
        with pytest.raises(ValueError, match="unique"):
            parse_manifest((SAMPLES / "im_channel.yaml").read_bytes() + extra)


def test_required_bindings_are_checked_at_install():
    manifest = parse_manifest((SAMPLES / "workbuddy-pack.yaml").read_bytes())
    slots = {"WORKBUDDY_MAIL_MCP_URL", "WORKBUDDY_TODO_MCP_URL", "workbuddy_mail_auth"}
    assert manifest.preview(slots)["missing_bindings"] == ["workbuddy_todo_auth"]
    with pytest.raises(ValueError, match="bindings"):
        manifest.require_bindings(slots)
    manifest.require_bindings(slots | {"workbuddy_todo_auth"})


@pytest.mark.asyncio
async def test_lifecycle_and_connection_are_separate():
    assert IMChannelPlugin.health_check is PluginBase.health_check
    assert list(inspect.signature(IMChannelPlugin.probe_connection).parameters) == [
        "self",
        "credentials",
        "channel_config",
    ]
    assert await PluginBase().health_check() == PluginHealthStatus(True)


def check_boundary(source, adapter=False, legacy=frozenset()):
    tree = ast.parse(source)
    dynamic = {"import_module", "__import__"}
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            for item in node.names:
                if item.name in dynamic:
                    dynamic.add(item.asname or item.name)
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            names = [(node.module or "") + "." + item.name for item in node.names]
        elif isinstance(node, ast.Import):
            names = [entry.name for entry in node.names]
        elif (
            isinstance(node, ast.Call)
            and getattr(node.func, "id", getattr(node.func, "attr", "")) in dynamic
        ):
            arg = (
                node.args[0]
                if node.args
                else next((k.value for k in node.keywords if k.arg == "name"), None)
            )
            assert isinstance(arg, ast.Constant) and isinstance(arg.value, str), (
                "unreviewed dynamic import"
            )
            names = [arg.value]
        else:
            continue
        for name in names:
            if name.split(".")[0] == "agentscope":
                if name in legacy:
                    continue
                assert adapter and not any(
                    piece.startswith("_") or piece == "*" for piece in name.split(".")
                )


LEGACY = frozenset(
    [
        "agentscope.app._router._schema._background_task.BackgroundTaskInfo",
        "agentscope.app._router._schema._background_task.to_info",
        "agentscope.app._router._workspace._stdio_rejection_reason",
        "agentscope.app._service.MCPRenderError",
        "agentscope.app._service.render_mcp",
        "agentscope.tool._builtin._backend.LocalBackend",
    ]
)


def test_native_import_boundary():
    for path in ROOT.rglob("*.py"):
        rel = path.relative_to(ROOT)
        if rel.parts[0] == "tests" or any(
            p.startswith(".") or p in {"venv", "__pycache__"} for p in rel.parts
        ):
            continue
        source = path.read_text(encoding="utf-8-sig")
        host = rel.parts[0] == "extensions" or rel.as_posix() in {
            "main.py",
            "plugins/native.py",
        }
        check_boundary(
            source,
            host,
            LEGACY if rel.as_posix() == "extensions/sdk_compat.py" else frozenset(),
        )
        if not host:
            assert "sdk_compat" not in source


@pytest.mark.parametrize(
    "source,adapter",
    [
        ("import agentscope as sdk", False),
        ("from agentscope.model import _private", True),
        (
            "from importlib import import_module as load; load('agentscope.event')",
            False,
        ),
        ("__import__('agentscope')", False),
        ("importlib.import_module(name='agentscope')", False),
    ],
)
def test_forbidden_import(source, adapter):
    with pytest.raises(AssertionError):
        check_boundary(source, adapter)
