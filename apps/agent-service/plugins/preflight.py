"""Bounded archive inspection. No extraction, imports or storage access."""

import ast
import hashlib
import io
import re
import stat
import zipfile
import zlib
from pathlib import PurePosixPath

from fastapi import APIRouter, UploadFile

from .manifest import parse_manifest

router = APIRouter(prefix="/synapse/workspace/plugins", include_in_schema=False)
LIMIT = 16 * 1024**2
SECRET = re.compile(
    rb"(?i)-----BEGIN [A-Z ]*PRIVATE KEY|(?:api[_-]?key|password|access_token|client_secret|authorization)[\"']?\s*[:=]\s*[\"']?[^\s\"']{4,}|\bsk-[a-zA-Z0-9_-]{16,}"
)
DATA = {".yaml", ".yml", ".md", ".txt", ".json", ".csv"}


def check_source(data: bytes) -> None:
    tree = ast.parse(data.decode("utf8"))
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            modules = [n.name for n in node.names]
        elif isinstance(node, ast.ImportFrom):
            modules = [node.module or ""]
        else:
            modules = []
        if any(
            m.split(".")[0]
            in {
                "os",
                "sys",
                "socket",
                "subprocess",
                "ctypes",
                "importlib",
                "requests",
                "httpx",
                "pickle",
            }
            for m in modules
        ):
            raise ValueError("archive: remove unsafe imports")
        if isinstance(node, ast.Name) and node.id in {
            "eval",
            "exec",
            "open",
            "compile",
            "__import__",
        }:
            raise ValueError("archive: remove dynamic execution or file access")


def inspect_package(data: bytes) -> dict:
    if not data or len(data) > LIMIT:
        raise ValueError("archive: choose a nonempty file up to 16 MiB")
    digest = hashlib.sha256(data).hexdigest()
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        if len(archive.infolist()) > 512:
            raise ValueError("archive: reduce to 512 entries")
        total = 0
        names = set()
        for item in archive.infolist():
            name = item.orig_filename
            mode = item.external_attr >> 16
            if (
                any(c in name for c in "\\:\x00")
                or any(
                    not part or part.startswith(".")
                    for part in name.removesuffix("/").split("/")
                )
                or name.casefold() in names
                or stat.S_IFMT(mode) not in {0, stat.S_IFREG, stat.S_IFDIR}
                or item.flag_bits & 1
                or item.compress_type not in {zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED}
            ):
                raise ValueError(
                    "archive: use unique relative paths and regular files only"
                )
            names.add(name.casefold())
            total += item.file_size
            if (
                item.file_size > 8 * 1024**2
                or total > 64 * 1024**2
                or item.file_size > 100 * max(1, item.compress_size)
            ):
                raise ValueError("archive: reduce file size or compression ratio")
        if "plugin.yaml" not in archive.namelist():
            raise ValueError("plugin.yaml: add the manifest at archive root")
        manifest = parse_manifest(archive.read("plugin.yaml"))
        if (
            len(data) > manifest.artifact.size_limit_mb * 1024** 2
            or manifest.artifact.sha256 not in {None, digest}
        ):
            raise ValueError("plugin.yaml: artifact: check size and digest")
        for item in archive.infolist():
            if item.is_dir():
                continue
            ext = PurePosixPath(item.filename).suffix.lower()
            content = archive.read(item)
            if SECRET.search(content):
                raise ValueError("archive: remove credentials and use credential slots")
            if ext == ".py" and manifest.plugin_type != "domain_pack":
                check_source(content)
            elif (
                ext not in DATA
                or b"\x00" in content
                or item.external_attr >> 16 & 0o111
            ):
                raise ValueError("archive: only non-executable data files are allowed")
            content.decode("utf8")
        if manifest.plugin_type != "domain_pack":
            raise ValueError(
                "entrypoint: sandbox unavailable, import a zero-code domain pack"
            )
        content_hash = hashlib.sha256()
        for directory in ("skills", "contracts", "tests"):
            for name in sorted(archive.namelist()):
                if name.startswith(directory + "/") and not name.endswith("/"):
                    content_hash.update(name.encode("utf8") + b"\0")
                    content_hash.update(
                        archive.read(name).replace(b"\r\n", b"\n") + b"\1"
                    )
        if (
            manifest.domain_pack.integrity.get("content_sha256")
            != content_hash.hexdigest()
        ):
            raise ValueError(
                "plugin.yaml: domain_pack.integrity.content_sha256: rebuild the data archive"
            )
        if manifest.artifact.format != "zip":
            raise ValueError("plugin.yaml: domain packs require ZIP format")
        knowledge = {}
        for name in sorted(archive.namelist()):
            if name.startswith("skills/") and name.endswith(
                ("/SKILL.md", "/composer_knowledge.md")
            ):
                knowledge[name] = archive.read(name).decode("utf8")
        if sum(len(value) for value in knowledge.values()) > 512000:
            raise ValueError("skills: reduce combined knowledge size")
        return {
            "knowledge": knowledge,
            "sha256": digest,
            "manifest": manifest.model_dump(mode="json"),
            "preview": manifest.preview(set()),
        }


@router.post("/preflight")
def preflight(file: UploadFile):
    try:
        return inspect_package(file.file.read(LIMIT + 1))
    except (
        UnicodeError,
        SyntaxError,
        RecursionError,
        zipfile.BadZipFile,
        zlib.error,
        EOFError,
        RuntimeError,
        NotImplementedError,
    ):
        return {"error": "archive: use a valid UTF-8 ZIP with supported entries"}
    except ValueError as exc:
        return {
            "error": str(exc)
            if str(exc).startswith(("archive:", "plugin.yaml:", "entrypoint:"))
            else "archive: check file structure"
        }
