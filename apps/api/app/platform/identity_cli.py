import argparse
import logging
import uuid

from sqlmodel import Session, select

from app.core.config import settings
from app.core.database import engine
from app.platform.application.connections import prepare_connection_create
from app.platform.application.external_provisioning import identity_provider_key
from app.platform.core.identity_models import (
    EnterpriseOidcIdentity,
    SocialClient,
    SocialClientCreate,
)
from app.platform.core.tenancy_models import Tenant
from app.platform.tenant_uow import PlatformTenantUnitOfWork

logger = logging.getLogger(__name__)


def bootstrap_legacy_connection(session: Session, tenant_id: uuid.UUID) -> SocialClient:
    tenant = session.get(Tenant, tenant_id)
    if not tenant or not tenant.is_active:
        raise ValueError("Target tenant is unavailable")
    if not all(
        (
            settings.ENTERPRISE_OIDC_ISSUER,
            settings.ENTERPRISE_OIDC_CLIENT_ID,
            settings.ENTERPRISE_OIDC_CLIENT_SECRET,
        )
    ):
        raise ValueError("Legacy OIDC configuration is incomplete")
    existing = session.exec(
        select(SocialClient).where(
            SocialClient.tenant_id == tenant_id,
            SocialClient.protocol == "oidc",
            SocialClient.issuer == settings.ENTERPRISE_OIDC_ISSUER,
            SocialClient.client_id == settings.ENTERPRISE_OIDC_CLIENT_ID,
        )
    ).first()
    if existing:
        return existing
    connection = prepare_connection_create(
        session=session,
        tenant_id=tenant_id,
        data=SocialClientCreate(
            name="OA 企业统一身份",
            code="enterprise-oa",
            protocol="oidc",
            social_type="keycloak",
            user_type="member",
            issuer=settings.ENTERPRISE_OIDC_ISSUER,
            discovery_url=settings.ENTERPRISE_OIDC_DISCOVERY_URL,
            client_id=settings.ENTERPRISE_OIDC_CLIENT_ID,
            client_secret=settings.ENTERPRISE_OIDC_CLIENT_SECRET,
            redirect_uri=settings.ENTERPRISE_OIDC_REDIRECT_URI,
            frontend_login_url=settings.ENTERPRISE_OIDC_FRONTEND_LOGIN_URL,
            scopes=settings.ENTERPRISE_OIDC_SCOPES,
            required_source="OA",
            claim_mapping={
                "username": "preferred_username",
                "display_name": "name",
                "source": "sync_source",
            },
            login_enabled=True,
            auto_provision=True,
            sync_enabled=True,
            sync_schedule_enabled=False,
        ),
    )
    session.add(connection)
    for identity in session.exec(
        select(EnterpriseOidcIdentity).where(
            EnterpriseOidcIdentity.provider == "enterprise_oidc",
            EnterpriseOidcIdentity.issuer.is_(None),
        )
    ).all():
        identity.issuer = connection.issuer
        identity.provider = identity_provider_key(connection.issuer)
        session.add(identity)
    session.flush()
    return connection


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Import the configured legacy OIDC connection"
    )
    parser.add_argument("command", choices=("bootstrap-legacy",))
    parser.add_argument("--tenant-id", required=True, type=uuid.UUID)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    with Session(engine) as session, PlatformTenantUnitOfWork(session, args.tenant_id):
        connection = bootstrap_legacy_connection(session, args.tenant_id)
        session.commit()
        logger.info(
            "OIDC connection imported id=%s code=%s", connection.id, connection.code
        )


if __name__ == "__main__":
    main()
