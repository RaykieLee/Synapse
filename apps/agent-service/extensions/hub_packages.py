"""Normalize bounded Hub skill packages before storing a workspace copy."""

import base64
import io
import stat
import tarfile
import zipfile
from pathlib import PurePosixPath

from agentscope.app.deps import get_current_user_id
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

router = APIRouter(prefix="/synapse/workspace", include_in_schema=False)

MAX_PACKAGE = 512 * 1024
MAX_FILES = 64


def _read_tar_entry(archive: tarfile.TarFile, item: tarfile.TarInfo) -> bytes:
    stream = archive.extractfile(item)
    if stream is None:
        raise ValueError("Skill archive entry cannot be read")
    return stream.read()


class SkillPackageRequest(BaseModel):
    hub_id: str = Field(max_length=80)
    card_id: str = Field(max_length=300)
    version: str | None = Field(default=None, max_length=120)


def normalize_package(kind, data):
    files = {}
    size = 0

    def add(name, byte_size, read):
        nonlocal size
        parts = name.split("/")
        if any(
            not p or p.startswith(".") or any(c in p for c in "\\:\x00") for p in parts
        ):
            raise ValueError("Invalid skill archive path")
        if (
            len(files) >= MAX_FILES
            or name in files
            or len(name) > 350
            or size + byte_size > MAX_PACKAGE
        ):
            raise ValueError("Skill archive exceeds installation limit")
        content = read()
        if len(content) != byte_size:
            raise ValueError("Invalid skill archive entry size")
        size += len(content)
        files[name] = content

    if kind == "zip":
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for item in archive.infolist():
                if item.is_dir():
                    continue
                if stat.S_IFMT(item.external_attr >> 16) not in {0, stat.S_IFREG}:
                    raise ValueError("Skill archive contains non-regular files")
                add(item.filename, item.file_size, lambda item=item: archive.read(item))
    else:
        with tarfile.open(fileobj=io.BytesIO(data), mode="r|*") as archive:
            for item in archive:
                if item.isdir():
                    continue
                if not item.isreg():
                    raise ValueError("Skill archive contains non-regular files")
                add(
                    item.name,
                    item.size,
                    lambda item=item: _read_tar_entry(archive, item),
                )
    roots = [
        PurePosixPath(name).parent
        for name in files
        if PurePosixPath(name).name == "SKILL.md"
    ]
    if len(roots) != 1 or len(roots[0].parts) > 1:
        raise ValueError("Skill archive must contain exactly one SKILL.md at its root")
    root = roots[0]
    if any(not PurePosixPath(name).is_relative_to(root) for name in files):
        raise ValueError("Skill archive has files outside its root")
    files = {
        str(PurePosixPath(name).relative_to(root)): content
        for name, content in files.items()
    }
    markdown = files.pop("SKILL.md").decode("utf-8")
    if markdown.startswith(("---\n", "---\r\n")):
        lines = markdown.splitlines(keepends=True)
        close = next(
            (i for i, line in enumerate(lines[1:], 1) if line.strip() == "---"), 0
        )
        if close:
            markdown = "".join(lines[close + 1 :]).strip()
    if not markdown.strip() or len(markdown) > 16000:
        raise ValueError("Skill instructions must contain 1–16000 characters")
    return {
        "instructions": markdown,
        "files": {
            name: base64.b64encode(content).decode("ascii")
            for name, content in files.items()
        },
    }


@router.post("/hub/skill-package")
async def fetch_package(
    body: SkillPackageRequest,
    request: Request,
    user_id: str = Depends(get_current_user_id),
):
    hub = request.app.state.skill_hubs.get(body.hub_id)
    if hub is None:
        raise HTTPException(404, "Hub not found")
    try:
        archive = await hub.download(user_id, body.card_id, version=body.version)
        data = bytearray()
        async for chunk in archive.stream:
            data.extend(chunk)
            if len(data) > MAX_PACKAGE:
                raise ValueError("Skill archive exceeds installation limit")
        return normalize_package(archive.format, data)
    except KeyError:
        raise HTTPException(404, "Hub item not found") from None
    except (OSError, ValueError, RuntimeError, tarfile.TarError, zipfile.BadZipFile):
        raise HTTPException(
            422, "Hub skill package is invalid or exceeds the workspace limits"
        ) from None
