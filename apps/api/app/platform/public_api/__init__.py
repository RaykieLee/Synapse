"""Stable platform contracts for business modules."""

from app.platform.public_api.files import (
    FileAssetDirectory,
    FileAssetSummary,
    SignedFileDownload,
)
from app.platform.public_api.mail import MailAccountSummary, TenantMailService
from app.platform.public_api.modules import EnabledModuleTenantDirectory
from app.platform.public_api.sensitive_values import (
    SensitiveValueProtectionError,
    SensitiveValueProtector,
)
from app.platform.public_api.users import UserDirectory, UserSummary
from app.platform.public_api.workspaces import WorkspaceDirectory


def get_sensitive_value_protector() -> SensitiveValueProtector:
    from app.platform.sensitive_values import get_sensitive_value_protector as default

    return default()

__all__ = [
    "SensitiveValueProtectionError",
    "SensitiveValueProtector",
    "FileAssetDirectory",
    "FileAssetSummary",
    "SignedFileDownload",
    "MailAccountSummary",
    "TenantMailService",
    "EnabledModuleTenantDirectory",
    "UserDirectory",
    "UserSummary",
    "WorkspaceDirectory",
    "get_sensitive_value_protector",
]
