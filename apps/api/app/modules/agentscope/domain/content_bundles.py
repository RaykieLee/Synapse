"""Match a pinned package to the MCP catalog without trusting its download URL."""

from fastapi import HTTPException


def reconcile(manifest, catalog):
    integrity = manifest["domain_pack"]["integrity"]
    name = integrity.get("bundle_name", manifest["id"])
    bundles = catalog.get("content_bundles") or []
    matches = [b for b in bundles if isinstance(b, dict) and b.get("name") == name]
    if len(matches) != 1:
        raise HTTPException(409, "服务缺少唯一的能力包声明，请核对包名称")
    b = matches[0]
    if (
        b.get("policy") != "pin_exact"
        or b.get("version") != manifest["version"]
        or b.get("sha256", b.get("content_sha256")) != integrity["content_sha256"]
        or b.get("compatible_contract_version", "2.0") != "2.0"
    ):
        raise HTTPException(409, "能力包版本或内容摘要与 MCP 声明不一致，保留原绑定")
