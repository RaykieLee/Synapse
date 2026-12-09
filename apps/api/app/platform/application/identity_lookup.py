import ipaddress
import json
import re
import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlmodel import Session, select

from app.core.tenancy import get_active_tenant_membership
from app.platform.core.external_identity_models import ExternalObjectBinding
from app.platform.core.identity_models import SocialClient, User

ALLOWLIST_KEY = "integration.identity.allowed_ips"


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


def _bindings(
    session: Session,
    tenant_id: uuid.UUID,
    *,
    system: str | None = None,
    external_id: str | None = None,
    user_id: uuid.UUID | None = None,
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
    identities = [
        IdentityReference(system="synapse", id=str(user.id), provenance="local")
    ]
    for binding, code in _bindings(session, tenant_id, user_id=user.id):
        identities.append(
            IdentityReference(system=code, id=binding.external_id, provenance="binding")
        )
    if _can_derive_wildfire(session, tenant_id):
        identities.extend(
            IdentityReference(
                system="wildfire", id=f"ap_{identity.id}", provenance="derived"
            )
            for identity in list(identities)
            if identity.system == "aiplus"
            and re.fullmatch(r"[1-9][0-9]{0,18}", identity.id)
        )
    identities.sort(key=lambda identity: (identity.system, identity.id))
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
