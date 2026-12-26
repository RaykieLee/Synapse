import io
import zipfile
from pathlib import Path

import pytest

from plugins.preflight import inspect_package

ROOT = Path(__file__).resolve().parents[2]
SEED = (ROOT / "plugins/seeds/platform-minimal/plugin.yaml").read_bytes()


def archive(extra=None, manifest=SEED):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as z:
        z.writestr("plugin.yaml", manifest)
        for name, data in (extra or {}).items():
            z.writestr(name, data)
    return buffer.getvalue()


def test_zero_code_seed():
    assert inspect_package(archive())["preview"]["missing_bindings"] == []


@pytest.mark.parametrize(
    ("name", "payload", "msg"),
    [
        ("../escape.md", "bad", "relative"),
        ("a.py", "print(1)", "non-executable"),
        ("a.txt", "api_key: sample-not-a-key", "credentials"),
        ("a.zip", "bad", "non-executable"),
        ("PLUGIN.YAML", "bad", "relative"),
        ("skills/a.md", "changed", "content_sha256"),
    ],
)
def test_rejected_archive(name, payload, msg):
    with pytest.raises(ValueError, match=msg):
        inspect_package(archive({name: payload}))


@pytest.mark.parametrize(
    ("source", "msg"),
    [("import os", "unsafe imports"), ("pass", "sandbox unavailable")],
)
def test_code_fail_closed(source, msg):
    manifest = (ROOT / "tests/plugin_manifests/im_channel.yaml").read_bytes()
    with pytest.raises(ValueError, match=msg):
        inspect_package(archive({"plugin.py": source}, manifest))
