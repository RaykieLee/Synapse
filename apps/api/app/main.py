from contextlib import asynccontextmanager

import sentry_sdk
from fastapi import FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from sqlmodel import Session
from starlette.middleware.cors import CORSMiddleware

from app.api.main import api_router
from app.core.config import settings
from app.core.database import engine
from app.core.metrics import build_metrics_response, metrics_middleware
from app.modules.access import get_runtime_manifest, validate_module_runtime
from app.modules.events import configure_event_deliveries
from app.modules.registry import get_module_definitions
from app.platform.core.external_identity_contracts import ExternalIdentityError
from app.platform.infra.audit import audit_operation_middleware


def custom_generate_unique_id(route: APIRoute) -> str:
    return f"{route.tags[0]}-{route.name}"


ERROR_CODE_BY_STATUS = {
    400: "BAD_REQUEST",
    401: "AUTH_TOKEN_INVALID",
    403: "USER_FORBIDDEN",
    429: "RATE_LIMITED",
    404: "NOT_FOUND",
    409: "CONFLICT",
    422: "VALIDATION_ERROR",
    500: "INTERNAL_SERVER_ERROR",
    503: "SERVICE_UNAVAILABLE",
}

ERROR_CODE_BY_MESSAGE = {
    "Incorrect email or password": "AUTH_INVALID_CREDENTIALS",
    "Inactive user": "USER_INACTIVE",
    "Could not validate credentials": "AUTH_TOKEN_INVALID",
    "Too many failed login attempts. Please try again later.": "AUTH_RATE_LIMITED",
    "Captcha verification required.": "AUTH_CAPTCHA_REQUIRED",
    "Captcha is invalid or expired.": "AUTH_CAPTCHA_INVALID",
    "Slider captcha verification is invalid or expired.": "AUTH_SLIDER_CAPTCHA_INVALID",
    "SMS verification code is invalid or expired.": "AUTH_SMS_CODE_INVALID",
    "SMS verification is unavailable.": "AUTH_SMS_UNAVAILABLE",
    "Incorrect mobile or verification code": "AUTH_SMS_INVALID",
    "Invalid mobile number": "AUTH_MOBILE_INVALID",
    "SMS verification code was sent recently.": "AUTH_SMS_RESEND_LIMITED",
    "Too many SMS verification requests.": "AUTH_SMS_RATE_LIMITED",
    "Public registration is disabled": "AUTH_REGISTER_DISABLED",
    "Invalid tenant code": "TENANT_CODE_INVALID",
    "Email already exists": "USER_EMAIL_CONFLICT",
    "User with this email already exists": "USER_EMAIL_CONFLICT",
    "Mobile already exists": "USER_MOBILE_CONFLICT",
    "User with this mobile already exists": "USER_MOBILE_CONFLICT",
    "Incorrect password": "AUTH_CURRENT_PASSWORD_INVALID",
    "New password cannot be the same as the current one": "AUTH_PASSWORD_UNCHANGED",
    "Email delivery is unavailable": "EMAIL_DELIVERY_UNAVAILABLE",
    "Tenant registration is not configured": "TENANT_REGISTER_NOT_CONFIGURED",
    "Tenant registration conflicts with existing data": "TENANT_REGISTER_CONFLICT",
    "MFA verification required.": "AUTH_MFA_REQUIRED",
    "MFA is disabled": "AUTH_MFA_DISABLED",
    "MFA is not configured.": "AUTH_MFA_NOT_CONFIGURED",
    "MFA has already been enabled.": "AUTH_MFA_ALREADY_ENABLED",
    "MFA verification code is invalid.": "AUTH_MFA_INVALID",
    "Current password is required": "AUTH_REAUTH_REQUIRED",
    "MFA setup is invalid. Please restart MFA setup.": "AUTH_MFA_SETUP_INVALID",
    "Enterprise OIDC is disabled": "AUTH_ENTERPRISE_OIDC_DISABLED",
    "Enterprise OIDC is not configured": "AUTH_ENTERPRISE_OIDC_NOT_CONFIGURED",
    "Enterprise OIDC state is invalid or expired": "AUTH_ENTERPRISE_OIDC_STATE_INVALID",
    "Enterprise OIDC login ticket is invalid or expired": "AUTH_ENTERPRISE_OIDC_TICKET_INVALID",
    "Enterprise OIDC identity is not linked to an active local user": "AUTH_ENTERPRISE_OIDC_USER_INVALID",
    "Enterprise OIDC identity token is invalid": "AUTH_ENTERPRISE_OIDC_TOKEN_INVALID",
    "QR code login is unavailable.": "AUTH_QR_UNAVAILABLE",
    "QR code login challenge is invalid or expired.": "AUTH_QR_EXPIRED",
    "QR code login credential is invalid.": "AUTH_QR_INVALID",
    "QR code login has not been confirmed.": "AUTH_QR_PENDING",
    "QR code login has already been confirmed.": "AUTH_QR_ALREADY_CONFIRMED",
    "QR code login tenant does not match the current tenant.": "AUTH_QR_TENANT_MISMATCH",
    "User not found": "USER_NOT_FOUND",
    "Built-in administrator cannot be modified": "USER_PROTECTED",
    "The user with this email already exists in the system.": "USER_EMAIL_CONFLICT",
    "The user is outside the current data scope": "USER_OUT_OF_DATA_SCOPE",
    "Cannot remove the last superuser": "LAST_SUPERUSER_REQUIRED",
    "Cannot delete the last superuser": "LAST_SUPERUSER_REQUIRED",
    "Super users are not allowed to delete themselves": "USER_SELF_DELETE_FORBIDDEN",
    "Users are not allowed to disable themselves": "USER_SELF_DISABLE_FORBIDDEN",
    "Department does not exist": "DEPARTMENT_NOT_FOUND",
    "Department not found": "DEPARTMENT_NOT_FOUND",
    "Department code already exists": "DEPARTMENT_CODE_CONFLICT",
    "Department has child departments": "DEPARTMENT_HAS_CHILDREN",
    "Department has users": "DEPARTMENT_HAS_USERS",
    "Department cannot be its own parent": "DEPARTMENT_PARENT_CYCLE",
    "Department parent cannot be a child": "DEPARTMENT_PARENT_CYCLE",
    "Leader user does not exist": "DEPARTMENT_LEADER_INVALID",
    "Post not found": "POST_NOT_FOUND",
    "Post code already exists": "POST_CODE_CONFLICT",
    "Post has users": "POST_IN_USE",
    "Role not found": "ROLE_NOT_FOUND",
    "Role code already exists": "ROLE_CODE_CONFLICT",
    "System role cannot be deleted": "ROLE_SYSTEM_PROTECTED",
    "System role code cannot be changed": "ROLE_SYSTEM_PROTECTED",
    "System role cannot be unmarked": "ROLE_SYSTEM_PROTECTED",
    "Built-in super_admin role cannot be disabled": "ROLE_SYSTEM_PROTECTED",
    "Role is assigned to users": "ROLE_IN_USE",
    "Platform management menus cannot be granted to tenant roles": "ROLE_PLATFORM_MENU_FORBIDDEN",
    "User has no active tenant": "TENANT_MEMBERSHIP_REQUIRED",
    "Tenant context is invalid": "TENANT_CONTEXT_INVALID",
    "Tenant membership is inactive": "MEMBERSHIP_INACTIVE",
    "Tenant not found": "TENANT_NOT_FOUND",
    "Tenant code already exists": "TENANT_CODE_CONFLICT",
    "Default tenant cannot be disabled": "TENANT_DEFAULT_PROTECTED",
    "Default tenant code cannot be changed": "TENANT_DEFAULT_PROTECTED",
    "Default tenant cannot be modified": "TENANT_DEFAULT_PROTECTED",
    "Tenant plan not found": "TENANT_PLAN_NOT_FOUND",
    "Tenant plan code already exists": "TENANT_PLAN_CODE_CONFLICT",
    "Tenant plan is in use": "TENANT_PLAN_IN_USE",
    "Tenant plan is disabled": "TENANT_PLAN_DISABLED",
    "Default tenant plan cannot be modified": "TENANT_DEFAULT_PLAN_PROTECTED",
    "Tenant initialization template not found": "TENANT_TEMPLATE_NOT_FOUND",
    "Tenant initialization template code already exists": "TENANT_TEMPLATE_CODE_CONFLICT",
    "Tenant initialization template is in use": "TENANT_TEMPLATE_IN_USE",
    "Template is in use": "TENANT_TEMPLATE_IN_USE",
    "Default template cannot be unset": "TENANT_TEMPLATE_DEFAULT_PROTECTED",
    "Default template cannot be disabled": "TENANT_TEMPLATE_DEFAULT_PROTECTED",
    "Default template cannot be deleted": "TENANT_TEMPLATE_DEFAULT_PROTECTED",
    "Administrator email and password must be provided together": "TENANT_ADMIN_CREDENTIALS_INCOMPLETE",
    "New tenant lifecycle status must be trial or formal": "TENANT_LIFECYCLE_INVALID",
    "Only a trial tenant can become formal": "TENANT_LIFECYCLE_INVALID",
    "Renewal expiry time must be in the future": "TENANT_LIFECYCLE_INVALID",
    "Archived tenant cannot be renewed": "TENANT_LIFECYCLE_INVALID",
    "Freeze reason is required": "TENANT_LIFECYCLE_INVALID",
    "Tenant cannot be frozen in current status": "TENANT_LIFECYCLE_INVALID",
    "Tenant is not frozen": "TENANT_LIFECYCLE_INVALID",
    "Expired tenant must be renewed before unfreeze": "TENANT_LIFECYCLE_INVALID",
    "Tenant administrator email already exists": "USER_EMAIL_CONFLICT",
    "Platform management menus cannot be granted to tenant plans": "TENANT_PLAN_MENU_FORBIDDEN",
    "Override end time must be after start time": "MODULE_OVERRIDE_TIME_INVALID",
    "Module entitlement override not found": "MODULE_OVERRIDE_NOT_FOUND",
    "Tenant member quota exceeded": "TENANT_MEMBER_QUOTA_EXCEEDED",
    "Tenant file quota exceeded": "TENANT_FILE_QUOTA_EXCEEDED",
    "Tenant storage quota exceeded": "TENANT_STORAGE_QUOTA_EXCEEDED",
    "Workspace context is required": "WORKSPACE_CONTEXT_REQUIRED",
    "Workspace context does not match request path": "CONTEXT_MISMATCH",
    "Current user does not have active access to this workspace": "WORKSPACE_MEMBERSHIP_REQUIRED",
    "Workspace not found": "WORKSPACE_NOT_FOUND",
    "Workspace is archived": "WORKSPACE_INACTIVE",
    "Workspace must retain at least one active owner": "LAST_OWNER_REQUIRED",
    "Workspace slug already exists": "SLUG_CONFLICT",
    "Workspace member not found": "WORKSPACE_MEMBER_NOT_FOUND",
    "New owner must be a different active member": "WORKSPACE_TRANSFER_SELF_NOT_ALLOWED",
    "Target user must be an active member of this workspace": "WORKSPACE_MEMBER_NOT_ACTIVE",
    "Target user does not have an active tenant membership": "TARGET_TENANT_MEMBERSHIP_INACTIVE",
    "Not enough permissions": "ITEM_FORBIDDEN",
    "The user doesn't have enough privileges": "USER_FORBIDDEN",
    "Module is not installed": "MODULE_NOT_INSTALLED",
    "Module is unavailable": "MODULE_UNAVAILABLE",
    "Tenant module entitlement is required": "TENANT_MODULE_ENTITLEMENT_REQUIRED",
    "Tenant module is disabled": "TENANT_MODULE_DISABLED",
    "Platform module cannot be disabled": "PLATFORM_MODULE_REQUIRED",
    "Platform module entitlement cannot be managed": "PLATFORM_MODULE_REQUIRED",
}


def resolve_error_code(*, status_code: int, detail: str, path: str) -> str:
    """Resolve stable API error codes from message mappings or HTTP status."""

    _ = path
    mapped = ERROR_CODE_BY_MESSAGE.get(detail)
    if mapped is not None:
        return mapped
    return ERROR_CODE_BY_STATUS.get(status_code, "REQUEST_ERROR")


def error_response(
    *,
    status_code: int,
    code: str,
    message: str,
    details: dict | list | None = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={
            "code": code,
            "message": message,
            "details": details if details is not None else {},
        },
        headers=headers,
    )


if settings.SENTRY_DSN and settings.ENVIRONMENT != "local":
    sentry_sdk.init(dsn=str(settings.SENTRY_DSN), enable_tracing=True)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    manifest = get_runtime_manifest()
    definitions = get_module_definitions()
    configure_event_deliveries(definitions[module.code] for module in manifest.modules)
    with Session(engine) as session:
        validate_module_runtime(session)
    yield


app = FastAPI(
    title=settings.PROJECT_NAME,
    openapi_url=f"{settings.API_V1_STR}/openapi.json",
    generate_unique_id_function=custom_generate_unique_id,
    lifespan=lifespan,
)

app.middleware("http")(audit_operation_middleware)
app.middleware("http")(metrics_middleware)


@app.exception_handler(ExternalIdentityError)
async def external_identity_error_handler(
    _request: Request, exc: ExternalIdentityError,
) -> JSONResponse:
    return error_response(
        status_code=exc.status_code,
        code=exc.code,
        message=exc.message,
    )


@app.exception_handler(HTTPException)
async def http_exception_handler(_request: Request, exc: HTTPException) -> JSONResponse:
    if isinstance(exc.detail, dict) and isinstance(exc.detail.get("message"), str):
        detail = exc.detail["message"]
        explicit_code = exc.detail.get("code")
        code = (
            explicit_code
            if isinstance(explicit_code, str) and explicit_code
            else resolve_error_code(
                status_code=exc.status_code, detail=detail, path=_request.url.path
            )
        )
        raw_details = exc.detail.get("details")
        details = raw_details if isinstance(raw_details, (dict, list)) else {}
        return error_response(
            status_code=exc.status_code,
            code=code,
            message=detail,
            details=details,
            headers=dict(exc.headers) if exc.headers else None,
        )
    detail = exc.detail if isinstance(exc.detail, str) else "Request failed"
    return error_response(
        status_code=exc.status_code,
        code=resolve_error_code(
            status_code=exc.status_code, detail=detail, path=_request.url.path
        ),
        message=detail,
        details={} if isinstance(exc.detail, str) else {"detail": exc.detail},
        headers=dict(exc.headers) if exc.headers else None,
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(
    _request: Request, exc: RequestValidationError
) -> JSONResponse:
    errors = exc.errors()
    if _request.url.path.startswith("/api/v1/ai/channels"):
        errors = [{"type": error["type"], "msg": "Invalid channel request field"} for error in errors]
    if _request.url.path.startswith(("/api/v1/ai/hub/", "/api/v1/ai/resources/", "/api/v1/ai/internal/mounts/", "/api/v1/ai/audio/", "/api/v1/ai/sessions/")):
        errors = [{k: value for k, value in error.items() if k not in {"input", "ctx"}} for error in errors]
    if _request.url.path.startswith(settings.API_V1_STR + "/mail/accounts"):
        errors = [{k: value for k, value in error.items() if k not in {"input", "ctx"}} for error in errors]
    return error_response(
        status_code=422,
        code="VALIDATION_ERROR",
        message="Request validation failed",
        details={"errors": jsonable_encoder(errors)},
    )


# Set all CORS enabled origins
if settings.all_cors_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.all_cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

app.include_router(api_router, prefix=settings.API_V1_STR)


@app.get("/metrics", include_in_schema=False, tags=["metrics"])
def read_metrics(request: Request):
    if not settings.METRICS_ENABLED:
        raise HTTPException(status_code=404, detail="Metrics are disabled")
    if settings.METRICS_AUTH_TOKEN:
        expected_authorization = f"Bearer {settings.METRICS_AUTH_TOKEN}"
        if request.headers.get("authorization") != expected_authorization:
            raise HTTPException(status_code=401, detail="Metrics authentication failed")
    return build_metrics_response()
