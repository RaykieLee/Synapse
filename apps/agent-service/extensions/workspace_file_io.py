"""Bounded filesystem operations for the local host and the Linux sandbox."""

import hashlib
import json
import os
import re
import stat
import sys
from contextlib import ExitStack, contextmanager
from uuid import uuid4


class FileFault(Exception):
    def __init__(self, code):
        self.code = code


_RESERVED = {"skills", "sessions", "data", "con", "prn", "aux", "nul"}


def parts_for(path):
    if not path:
        return []
    parts = path.split("/")
    if (
        len(path) > 512
        or len(parts) > 24
        or any(
            not part
            or len(part.encode()) > 255
            or part.startswith((".", "~"))
            or part.endswith((".", " "))
            or re.search(r'[\\:%<>"|?*\x00-\x1f\x7f]', part)
            or part.split(".")[0].lower() in _RESERVED
            or re.fullmatch(r"(?i)(com|lpt)[0-9¹²³]", part.split(".")[0])
            for part in parts
        )
    ):
        raise FileFault("invalid_path")
    return parts


def linked(info):
    return stat.S_ISLNK(info.st_mode) or bool(
        getattr(info, "st_file_attributes", 0) & 0x400
    )


@contextmanager
def parent_dir(root, parts):
    flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
    with ExitStack() as handles:
        path = root
        if os.name == "nt":
            for part in ("", *parts):
                path = os.path.join(path, part) if part else path
                info = os.lstat(path)
                if linked(info) or not stat.S_ISDIR(info.st_mode):
                    raise FileFault("invalid_path")
            yield path, None
        else:
            # Walk through directory descriptors. Symlink replacement cannot
            # redirect a later open or rename into a different tree.
            fd = os.open(path, flags)
            handles.callback(os.close, fd)
            for part in parts:
                fd = os.open(part, flags, dir_fd=fd)
                handles.callback(os.close, fd)
            yield path, fd


def valid_regular(info):
    return stat.S_ISREG(info.st_mode) and not linked(info) and info.st_nlink == 1


def inspect_file(name, fd):
    info = os.stat(name, dir_fd=fd, follow_symlinks=False)
    if not valid_regular(info):
        raise FileFault("invalid_path")
    return info


def bounded_read(name, fd, limit):
    inspect_file(name, fd)
    flags = (
        os.O_RDONLY
        | getattr(os, "O_NOFOLLOW", 0)
        | getattr(os, "O_NONBLOCK", 0)
        | getattr(os, "O_BINARY", 0)
    )
    with os.fdopen(os.open(name, flags, dir_fd=fd), "rb") as stream:
        info = os.fstat(stream.fileno())
        if not valid_regular(info):
            raise FileFault("invalid_path")
        if info.st_size > limit:
            raise FileFault("oversize")
        content = stream.read(limit + 1)
    if len(content) > limit:
        raise FileFault("oversize")
    return content


def decode_text(content):
    try:
        text = content.decode("utf-8")
    except UnicodeDecodeError:
        raise FileFault("binary") from None
    if re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", text):
        raise FileFault("binary")
    return text


def operate(root, operation, path, limit, revision=None, content=b""):
    parts = parts_for(path)
    if operation != "list" and not parts:
        raise FileFault("invalid_path")
    try:
        with parent_dir(root, parts if operation == "list" else parts[:-1]) as (
            parent,
            fd,
        ):
            if operation == "list":
                entries = []
                scanned = 0
                with os.scandir(fd if fd is not None else parent) as directory:
                    for entry in directory:
                        scanned += 1
                        if scanned > 2000:
                            raise FileFault("directory_limit")
                        try:
                            parts_for(entry.name)
                            # Windows DirEntry.stat() does not report the link count.
                            info = (
                                os.lstat(entry.path)
                                if fd is None
                                else entry.stat(follow_symlinks=False)
                            )
                        except (FileFault, FileNotFoundError):
                            continue
                        is_dir = stat.S_ISDIR(info.st_mode) and not linked(info)
                        if is_dir or valid_regular(info):
                            entries.append(
                                {
                                    "name": entry.name,
                                    "is_dir": is_dir,
                                    "size": None if is_dir else info.st_size,
                                }
                            )
                return sorted(
                    entries,
                    key=lambda item: (not item["is_dir"], item["name"].casefold()),
                )

            name = os.path.join(parent, parts[-1]) if fd is None else parts[-1]
            if operation == "metadata":
                if inspect_file(name, fd).st_size > limit:
                    raise FileFault("oversize")
                return None
            if operation == "delete":
                inspect_file(name, fd)
                os.unlink(name, dir_fd=fd)
                return None
            if operation == "download":
                return bounded_read(name, fd, limit)
            if operation == "text":
                data = bounded_read(name, fd, limit)
                return {
                    "text": decode_text(data),
                    "revision": hashlib.sha256(data).hexdigest(),
                }
            if operation not in {"create", "write"}:
                raise FileFault("invalid_path")
            if len(content) > limit:
                raise FileFault("oversize")
            decode_text(content)
            if operation == "write":
                old = bounded_read(name, fd, limit)
                decode_text(old)
                if hashlib.sha256(old).hexdigest() != revision:
                    raise FileFault("conflict")

            temp = f".synapse-{uuid4().hex}.tmp"
            if fd is None:
                temp = os.path.join(parent, temp)
            flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0)
            with os.fdopen(os.open(temp, flags, 0o600, dir_fd=fd), "wb") as stream:
                try:
                    stream.write(content)
                    stream.close()
                    if operation == "create":
                        if fd is None:
                            os.rename(temp, name)
                        else:
                            os.link(
                                temp,
                                name,
                                src_dir_fd=fd,
                                dst_dir_fd=fd,
                                follow_symlinks=False,
                            )
                    else:
                        os.replace(temp, name, src_dir_fd=fd, dst_dir_fd=fd)
                finally:
                    try:
                        os.unlink(temp, dir_fd=fd)
                    except FileNotFoundError:
                        pass
            return None
    except FileNotFoundError:
        raise FileFault("not_found") from None
    except FileExistsError:
        raise FileFault("conflict") from None
    except (NotADirectoryError, PermissionError, OSError):
        raise FileFault("invalid_path") from None


if __name__ == "__main__":
    operation, root, path, raw_limit, revision, raw_size = sys.argv[1:]
    try:
        result = operate(
            root,
            operation,
            path,
            int(raw_limit),
            revision,
            sys.stdin.buffer.read(int(raw_size)),
        )
    except FileFault as fault:
        print("SYNAPSE_FILE_ERROR=" + fault.code, file=sys.stderr)
        sys.exit(2)
    if isinstance(result, bytes):
        sys.stdout.buffer.write(result)
    else:
        print(json.dumps(result))
