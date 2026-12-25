import uuid

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, ProgrammingError
from sqlmodel import Session, delete

from app.core.database import engine
from app.core.tenancy_constants import DEFAULT_TENANT_ID
from app.platform.core.external_identity_models import ExternalObjectBinding
from app.platform.core.identity_models import SocialClient
from app.platform.core.tenancy_models import Tenant
from app.platform.migration_metadata import platform_table_owners
from app.platform.tenant_uow import PlatformTenantUnitOfWork
from tests.platform.identity_runtime_support import identity_runtime_engine


def connection_for(tenant_id: uuid.UUID, code: str) -> SocialClient:
    return SocialClient(
        tenant_id=tenant_id,
        name=code,
        code=code,
        protocol="oidc",
        social_type="keycloak",
        user_type="admin",
        client_id="directory-test",
        issuer="https://identity.example.test/realms/oa",
        login_enabled=True,
    )


def test_multiple_oidc_connections_keep_distinct_codes_and_public_projection(
    db: Session,
) -> None:
    first_code = f"identity-model-{uuid.uuid4().hex}"
    second_code = f"identity-model-{uuid.uuid4().hex}"
    first = connection_for(DEFAULT_TENANT_ID, first_code)
    second = connection_for(DEFAULT_TENANT_ID, second_code)
    second.login_enabled = False
    with PlatformTenantUnitOfWork(db, DEFAULT_TENANT_ID, privileged=True):
        db.add(first)
        db.add(second)
        db.commit()
    try:
        with Session(engine) as session:
            result = session.execute(
                text("SELECT * FROM public.synapse_public_oidc_connections(:code)"),
                {"code": first_code},
            )
            assert set(result.keys()) == {
                "id",
                "tenant_id",
                "code",
                "name",
                "tenant_name",
            }
            assert result.one().id == first.id
            assert (
                session.execute(
                    text("SELECT * FROM public.synapse_public_oidc_connections(:code)"),
                    {"code": second_code},
                ).first()
                is None
            )
            with PlatformTenantUnitOfWork(session, DEFAULT_TENANT_ID):
                session.add(connection_for(DEFAULT_TENANT_ID, first_code))
                with pytest.raises(IntegrityError):
                    session.flush()
                session.rollback()
    finally:
        with PlatformTenantUnitOfWork(db, DEFAULT_TENANT_ID, privileged=True):
            db.exec(
                delete(SocialClient).where(SocialClient.id.in_([first.id, second.id]))
            )
            db.commit()


def test_external_binding_rejects_connection_from_another_tenant(db: Session) -> None:
    other_tenant = Tenant(
        code=f"identity-scope-{uuid.uuid4().hex[:12]}",
        name="External identity isolation",
    )
    db.add(other_tenant)
    db.commit()
    connection = connection_for(DEFAULT_TENANT_ID, f"identity-model-{uuid.uuid4().hex}")
    with PlatformTenantUnitOfWork(db, DEFAULT_TENANT_ID, privileged=True):
        db.add(connection)
        db.commit()
    try:
        with Session(engine) as session:
            with PlatformTenantUnitOfWork(session, other_tenant.id):
                session.add(
                    ExternalObjectBinding(
                        tenant_id=other_tenant.id,
                        connection_id=connection.id,
                        object_type="department",
                        external_id="oa-department-1",
                    ),
                )
                with pytest.raises(IntegrityError):
                    session.flush()
                session.rollback()
    finally:
        with PlatformTenantUnitOfWork(db, DEFAULT_TENANT_ID, privileged=True):
            db.exec(delete(SocialClient).where(SocialClient.id == connection.id))
            db.commit()
        db.delete(other_tenant)
        db.commit()


def test_directory_tables_have_one_owner_and_forced_row_security(db: Session) -> None:
    tables = {
        "externalobjectbinding",
        "externaldepartmentmembership",
        "externalpostmembership",
        "directorysyncrun",
        "directorysyncitem",
    }
    owners = platform_table_owners()
    assert all(owners[table] == "core.external-identity" for table in tables)
    rows = db.execute(
        text(
            "SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class "
            "WHERE relnamespace = 'public'::regnamespace AND relname = ANY(:tables)"
        ),
        {"tables": sorted(tables)},
    ).all()
    assert {row.relname for row in rows} == tables
    assert all(row.relrowsecurity and row.relforcerowsecurity for row in rows)


def test_runtime_role_reads_only_current_tenant_and_public_projection(
    db: Session,
) -> None:
    connection = connection_for(DEFAULT_TENANT_ID, f"runtime-{uuid.uuid4().hex}")
    with PlatformTenantUnitOfWork(db, DEFAULT_TENANT_ID, privileged=True):
        db.add(connection)
        db.flush()
        binding = ExternalObjectBinding(
            tenant_id=DEFAULT_TENANT_ID,
            connection_id=connection.id,
            object_type="department",
            external_id="runtime-department",
        )
        db.add(binding)
        db.commit()
    try:
        with identity_runtime_engine() as runtime_engine:
            with Session(runtime_engine) as session:
                role = session.execute(
                    text(
                        "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user"
                    )
                ).one()
                assert not role.rolsuper and not role.rolbypassrls
                assert (
                    session.execute(
                        text(
                            "SELECT id FROM externalobjectbinding WHERE id=:binding_id"
                        ),
                        {"binding_id": binding.id},
                    ).first()
                    is None
                )
                projected = session.execute(
                    text("SELECT * FROM public.synapse_public_oidc_connections(:code)"),
                    {"code": connection.code},
                )
                assert set(projected.keys()) == {
                    "id",
                    "tenant_id",
                    "code",
                    "name",
                    "tenant_name",
                }
                assert projected.one().id == connection.id
                with PlatformTenantUnitOfWork(session, DEFAULT_TENANT_ID):
                    assert session.get(ExternalObjectBinding, binding.id) is not None
                    with pytest.raises(ProgrammingError, match="row-level security"):
                        session.execute(
                            text(
                                "INSERT INTO externalobjectbinding (id,tenant_id,connection_id,object_type,external_id,created_at,updated_at) "
                                "VALUES (:id,:tenant,:connection,'department','forbidden',now(),now())"
                            ),
                            {
                                "id": uuid.uuid4(),
                                "tenant": uuid.uuid4(),
                                "connection": connection.id,
                            },
                        )
                    session.rollback()
    finally:
        with PlatformTenantUnitOfWork(db, DEFAULT_TENANT_ID, privileged=True):
            db.exec(
                delete(ExternalObjectBinding).where(
                    ExternalObjectBinding.connection_id == connection.id
                )
            )
            db.exec(delete(SocialClient).where(SocialClient.id == connection.id))
            db.commit()
