import ipaddress
import json
import re
import uuid
from collections.abc import Collection
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import and_, func, or_
from sqlmodel import Session, col, select

from app.core.clock import get_datetime_utc
from app.core.tenancy import get_active_tenant_membership
from app.platform.core.authorization_models import Department, Post, UserPost
from app.platform.core.external_identity_models import ExternalObjectBinding
from app.platform.core.identity_models import SocialClient, User
from app.platform.core.tenancy_models import (
    Tenant,
    TenantLifecycleStatus,
    TenantMembership,
    TenantProfile,
)

ALLOWLIST_KEY = "integration.identity.allowed_ips"
ALLOWLIST_ENABLED_KEY = "integration.identity.ip_allowlist_enabled"


class IdentityLookupError(Exception):
    def __init__(self, code: str, status: int = 404):
        self.code = code
        self.status = status
        super().__init__(code)


class IdentityQuery(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    system: str = Field(min_length=1, max_length=64)
    id: str = Field(min_length=1, max_length=255)


class IdentityConversionQuery(IdentityQuery):
    target_system: str = Field(min_length=1, max_length=64)


class IdentityUserSearchQuery(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    keyword: str = Field(min_length=1, max_length=100)
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=20, ge=1, le=100)


class IdentityReference(BaseModel):
    system: str
    id: str
    provenance: Literal["local", "binding", "derived"]


class IdentityConversionResult(BaseModel):
    tenant_id: uuid.UUID
    user_id: uuid.UUID
    identities: list[IdentityReference]


class PersonLookupResult(IdentityConversionResult):
    full_name: str | None
    email: str
    mobile: str | None
    avatar_url: str | None
    department_id: uuid.UUID | None


class UserDepartmentSummary(BaseModel):
    id: uuid.UUID
    name: str
    code: str


class UserPostSummary(BaseModel):
    id: uuid.UUID
    name: str
    code: str


class UserSearchItem(BaseModel):
    user_id: uuid.UUID
    username: str
    full_name: str | None
    email: str
    mobile: str | None
    avatar_url: str | None
    department: UserDepartmentSummary | None
    posts: list[UserPostSummary]
    identities: list[IdentityReference]


class IdentityUserSearchResult(BaseModel):
    tenant_id: uuid.UUID
    keyword: str
    items: list[UserSearchItem]
    total: int
    page: int
    page_size: int


def ip_is_allowed(peer: str | None, value: str) -> bool:
    try:
        address = ipaddress.ip_address(peer or "")
        if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped:
            address = address.ipv4_mapped
        entries = json.loads(value)
        if not isinstance(entries, list) or not entries:
            return False
        networks = []
        for entry in entries:
            if not isinstance(entry, str):
                return False
            network = ipaddress.ip_network(entry, strict=False)
            if network.prefixlen == 0:
                return False
            networks.append(network)
        return any(
            address.version == network.version and address in network
            for network in networks
        )
    except (ValueError, TypeError):
        return False


def ip_allowlist_enabled(value: str | None) -> bool:
    if value is None:
        return True
    return value.strip().lower() not in {"false", "0", "no", "off"}


def _bindings(
    session: Session,
    tenant_id: uuid.UUID,
    *,
    system: str | None = None,
    external_id: str | None = None,
    user_id: uuid.UUID | None = None,
    user_ids: Collection[uuid.UUID] | None = None,
) -> list[tuple[ExternalObjectBinding, str]]:
    statement = (
        select(ExternalObjectBinding, SocialClient.code)
        .join(SocialClient, SocialClient.id == ExternalObjectBinding.connection_id)
        .where(
            ExternalObjectBinding.tenant_id == tenant_id,
            SocialClient.tenant_id == tenant_id,
            SocialClient.is_active,
            SocialClient.code.is_not(None),
            SocialClient.code != "",
            ExternalObjectBinding.object_type == "user",
            ExternalObjectBinding.status == "linked",
            ExternalObjectBinding.external_enabled,
        )
    )
    if system is not None:
        statement = statement.where(SocialClient.code == system)
    if external_id is not None:
        statement = statement.where(ExternalObjectBinding.external_id == external_id)
    if user_id is not None:
        statement = statement.where(ExternalObjectBinding.internal_id == user_id)
    if user_ids is not None:
        statement = statement.where(ExternalObjectBinding.internal_id.in_(user_ids))
    return list(session.exec(statement).all())


def _can_derive_wildfire(session: Session, tenant_id: uuid.UUID) -> bool:
    return (
        session.exec(
            select(SocialClient.id).where(
                SocialClient.tenant_id == tenant_id,
                SocialClient.code == "wildfire",
            )
        ).first()
        is None
    )


def _identity_references(
    user_id: uuid.UUID,
    bindings: list[tuple[ExternalObjectBinding, str]],
    *,
    derive_wildfire: bool,
) -> list[IdentityReference]:
    identities = [
        IdentityReference(system="synapse", id=str(user_id), provenance="local")
    ]
    for binding, code in bindings:
        identities.append(
            IdentityReference(system=code, id=binding.external_id, provenance="binding")
        )
    if derive_wildfire:
        identities.extend(
            IdentityReference(
                system="wildfire", id=f"ap_{identity.id}", provenance="derived"
            )
            for identity in list(identities)
            if identity.system == "aiplus"
            and re.fullmatch(r"[1-9][0-9]{0,18}", identity.id)
        )
    identities.sort(key=lambda identity: (identity.system, identity.id))
    return identities


def _resolve_user_id(
    session: Session, tenant_id: uuid.UUID, query: IdentityQuery
) -> uuid.UUID:
    if query.system == "synapse":
        try:
            return uuid.UUID(query.id)
        except ValueError:
            raise IdentityLookupError("IDENTITY_NOT_FOUND") from None
    rows = _bindings(session, tenant_id, system=query.system, external_id=query.id)
    user_ids = {binding.internal_id for binding, _code in rows if binding.internal_id}
    if (
        not user_ids
        and query.system == "wildfire"
        and re.fullmatch(r"ap_[1-9][0-9]{0,18}", query.id)
        and _can_derive_wildfire(session, tenant_id)
    ):
        rows = _bindings(session, tenant_id, system="aiplus", external_id=query.id[3:])
        for binding, _code in rows:
            if binding.internal_id:
                user_ids.add(binding.internal_id)
    if not user_ids:
        raise IdentityLookupError("IDENTITY_NOT_FOUND")
    if len(user_ids) != 1:
        raise IdentityLookupError("IDENTITY_AMBIGUOUS", 409)
    return user_ids.pop()


def lookup_person(
    session: Session, tenant_id: uuid.UUID, query: IdentityQuery
) -> PersonLookupResult:
    user_id = _resolve_user_id(session, tenant_id, query)
    membership = get_active_tenant_membership(
        session=session, user_id=user_id, tenant_id=tenant_id
    )
    if membership is None:
        raise IdentityLookupError("IDENTITY_NOT_FOUND")
    user = session.get(User, user_id)
    if user is None or not user.is_active:
        raise IdentityLookupError("IDENTITY_NOT_FOUND")
    identities = _identity_references(
        user.id,
        _bindings(session, tenant_id, user_id=user.id),
        derive_wildfire=_can_derive_wildfire(session, tenant_id),
    )
    return PersonLookupResult(
        tenant_id=tenant_id,
        user_id=user.id,
        identities=identities,
        full_name=user.full_name,
        email=str(user.email),
        mobile=user.mobile,
        avatar_url=user.avatar_url,
        department_id=membership[0].department_id,
    )


def convert_identity(
    session: Session, tenant_id: uuid.UUID, query: IdentityConversionQuery
) -> IdentityConversionResult:
    person = lookup_person(session, tenant_id, query)
    matches = [
        identity
        for identity in person.identities
        if identity.system == query.target_system
    ]
    if not matches:
        raise IdentityLookupError("TARGET_IDENTITY_NOT_FOUND")
    return IdentityConversionResult(
        tenant_id=tenant_id, user_id=person.user_id, identities=matches
    )


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _search_user_ids(
    session: Session, tenant_id: uuid.UUID, query: IdentityUserSearchQuery
) -> tuple[list[uuid.UUID], int]:
    now = get_datetime_utc()
    pattern = f"%{_escape_like(query.keyword)}%"
    derived_aiplus_id = None
    if (
        re.fullmatch(r"ap_[1-9][0-9]{0,18}", query.keyword)
        and _can_derive_wildfire(session, tenant_id)
    ):
        derived_aiplus_id = query.keyword[3:]

    post_match = (
        select(UserPost.user_id)
        .join(
            Post,
            and_(
                Post.id == UserPost.post_id,
                Post.tenant_id == UserPost.tenant_id,
            ),
        )
        .where(
            UserPost.tenant_id == tenant_id,
            Post.tenant_id == tenant_id,
            Post.name.ilike(pattern, escape="\\"),
        )
    )
    search_conditions = [
        ExternalObjectBinding.external_username.ilike(pattern, escape="\\"),
        ExternalObjectBinding.external_id.ilike(pattern, escape="\\"),
        ExternalObjectBinding.email.ilike(pattern, escape="\\"),
        ExternalObjectBinding.display_name.ilike(pattern, escape="\\"),
        ExternalObjectBinding.user_no.ilike(pattern, escape="\\"),
        User.full_name.ilike(pattern, escape="\\"),
        User.email.ilike(pattern, escape="\\"),
        User.mobile.ilike(pattern, escape="\\"),
        Department.name.ilike(pattern, escape="\\"),
        User.id.in_(post_match),
    ]
    if derived_aiplus_id is not None:
        search_conditions.append(
            and_(
                SocialClient.code == "aiplus",
                ExternalObjectBinding.external_id == derived_aiplus_id,
            )
        )

    matched = (
        select(
            User.id.label("user_id"),
            func.min(func.lower(ExternalObjectBinding.external_username)).label(
                "sort_username"
            ),
        )
        .join(
            TenantMembership,
            and_(
                TenantMembership.user_id == User.id,
                TenantMembership.tenant_id == tenant_id,
            ),
        )
        .join(Tenant, Tenant.id == TenantMembership.tenant_id)
        .outerjoin(TenantProfile, TenantProfile.tenant_id == Tenant.id)
        .outerjoin(
            Department,
            and_(
                Department.id == TenantMembership.department_id,
                Department.tenant_id == TenantMembership.tenant_id,
            ),
        )
        .join(
            ExternalObjectBinding,
            and_(
                ExternalObjectBinding.internal_id == User.id,
                ExternalObjectBinding.tenant_id == tenant_id,
            ),
        )
        .join(
            SocialClient,
            and_(
                SocialClient.id == ExternalObjectBinding.connection_id,
                SocialClient.tenant_id == tenant_id,
            ),
        )
        .where(
            SocialClient.is_active,
            SocialClient.code.is_not(None),
            SocialClient.code != "",
            ExternalObjectBinding.object_type == "user",
            ExternalObjectBinding.status == "linked",
            ExternalObjectBinding.external_enabled,
            ExternalObjectBinding.internal_id.is_not(None),
            ExternalObjectBinding.external_username.is_not(None),
            ExternalObjectBinding.external_username != "",
            or_(*search_conditions),
            TenantMembership.is_active,
            Tenant.is_active,
            User.is_active,
            or_(
                TenantProfile.tenant_id.is_(None),
                TenantProfile.lifecycle_status.in_(
                    [TenantLifecycleStatus.TRIAL, TenantLifecycleStatus.FORMAL]
                ),
            ),
            or_(
                TenantProfile.service_expires_at.is_(None),
                TenantProfile.service_expires_at > now,
            ),
            or_(
                TenantProfile.lifecycle_status != TenantLifecycleStatus.TRIAL,
                TenantProfile.trial_ends_at.is_(None),
                TenantProfile.trial_ends_at > now,
            ),
        )
        .group_by(User.id)
        .subquery()
    )
    total = session.exec(select(func.count()).select_from(matched)).one()
    user_ids = session.exec(
        select(matched.c.user_id)
        .order_by(matched.c.sort_username, matched.c.user_id)
        .offset((query.page - 1) * query.page_size)
        .limit(query.page_size)
    ).all()
    return list(user_ids), total


def _canonical_username(
    bindings: list[tuple[ExternalObjectBinding, str]],
) -> str | None:
    preferred = next(
        (
            binding.external_username
            for binding, code in bindings
            if code == "enterprise-oa" and binding.external_username
        ),
        None,
    )
    if preferred:
        return preferred
    return next(
        (
            binding.external_username
            for binding, _code in sorted(bindings, key=lambda row: row[1])
            if binding.external_username
        ),
        None,
    )


def search_users(
    session: Session, tenant_id: uuid.UUID, query: IdentityUserSearchQuery
) -> IdentityUserSearchResult:
    user_ids, total = _search_user_ids(session, tenant_id, query)
    if not user_ids:
        return IdentityUserSearchResult(
            tenant_id=tenant_id,
            keyword=query.keyword,
            items=[],
            total=total,
            page=query.page,
            page_size=query.page_size,
        )

    users = {
        user.id: user
        for user in session.exec(select(User).where(User.id.in_(user_ids))).all()
    }
    memberships = {
        membership.user_id: membership
        for membership in session.exec(
            select(TenantMembership).where(
                TenantMembership.tenant_id == tenant_id,
                TenantMembership.user_id.in_(user_ids),
                TenantMembership.is_active,
            )
        ).all()
    }
    bindings_by_user: dict[uuid.UUID, list[tuple[ExternalObjectBinding, str]]] = {
        user_id: [] for user_id in user_ids
    }
    for binding, code in _bindings(session, tenant_id, user_ids=user_ids):
        if binding.internal_id in bindings_by_user:
            bindings_by_user[binding.internal_id].append((binding, code))

    department_ids = {
        membership.department_id
        for membership in memberships.values()
        if membership.department_id is not None
    }
    departments = (
        {
            department.id: department
            for department in session.exec(
                select(Department).where(
                    Department.tenant_id == tenant_id,
                    Department.id.in_(department_ids),
                )
            ).all()
        }
        if department_ids
        else {}
    )
    posts_by_user: dict[uuid.UUID, list[UserPostSummary]] = {
        user_id: [] for user_id in user_ids
    }
    for post, user_id in session.exec(
        select(Post, UserPost.user_id)
        .join(UserPost, UserPost.post_id == Post.id)
        .where(
            UserPost.tenant_id == tenant_id,
            Post.tenant_id == tenant_id,
            UserPost.user_id.in_(user_ids),
        )
        .order_by(col(Post.sort), col(Post.created_at))
    ).all():
        posts_by_user[user_id].append(
            UserPostSummary(id=post.id, name=post.name, code=post.code)
        )

    derive_wildfire = _can_derive_wildfire(session, tenant_id)
    items: list[UserSearchItem] = []
    for user_id in user_ids:
        user = users.get(user_id)
        membership = memberships.get(user_id)
        bindings = bindings_by_user.get(user_id, [])
        username = _canonical_username(bindings)
        if user is None or membership is None or username is None:
            continue
        department = (
            departments.get(membership.department_id)
            if membership.department_id is not None
            else None
        )
        items.append(
            UserSearchItem(
                user_id=user.id,
                username=username,
                full_name=user.full_name,
                email=str(user.email),
                mobile=user.mobile,
                avatar_url=user.avatar_url,
                department=(
                    UserDepartmentSummary(
                        id=department.id,
                        name=department.name,
                        code=department.code,
                    )
                    if department
                    else None
                ),
                posts=posts_by_user.get(user.id, []),
                identities=_identity_references(
                    user.id,
                    bindings,
                    derive_wildfire=derive_wildfire,
                ),
            )
        )
    return IdentityUserSearchResult(
        tenant_id=tenant_id,
        keyword=query.keyword,
        items=items,
        total=total,
        page=query.page,
        page_size=query.page_size,
    )
