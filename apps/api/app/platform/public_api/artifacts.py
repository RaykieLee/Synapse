"""Immutable private storage for content-addressed artifacts."""

import hashlib

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import HTTPException

from app.platform.infra.storage import _get_s3_client, get_default_storage_channel


def store_once(path: str, data: bytes) -> tuple[str, str]:
    channel = get_default_storage_channel()
    key = "/".join(filter(None, [channel.object_prefix.strip("/"), path]))
    if not channel.bucket:
        raise HTTPException(503, "未配置插件制品存储，请联系管理员")
    try:
        client = _get_s3_client(channel)
        try:
            client.put_object(
                Bucket=channel.bucket, Key=key, Body=data, IfNoneMatch="*"
            )
        except ClientError as exc:
            if exc.response.get("ResponseMetadata", {}).get("HTTPStatusCode") != 412:
                raise
            body = client.get_object(Bucket=channel.bucket, Key=key)["Body"]
            try:
                existing = body.read(len(data) + 1)
            finally:
                body.close()
            if hashlib.sha256(existing).digest() != hashlib.sha256(data).digest():
                raise HTTPException(409, "制品摘要冲突，禁止覆盖")
    except ClientError, BotoCoreError:
        raise HTTPException(503, "制品存储暂不可用，请重试") from None
    return channel.bucket, key


def read_verified(bucket: str, key: str, digest: str, size: int) -> bytes:
    channel = get_default_storage_channel()
    if bucket != channel.bucket or not 0 < size <= 16 * 1024**2:
        raise HTTPException(409, "制品存储位置或大小已变化")
    try:
        stream = _get_s3_client(channel).get_object(Bucket=bucket, Key=key)["Body"]
        try:
            data = stream.read(size + 1)
        finally:
            stream.close()
    except ClientError, BotoCoreError:
        raise HTTPException(503, "无法读取制品，请检查存储后重试") from None
    if len(data) != size or hashlib.sha256(data).hexdigest() != digest:
        raise HTTPException(409, "制品校验失败，已保留运行版本")
    return data
