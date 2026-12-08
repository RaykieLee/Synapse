import uuid
from contextlib import contextmanager

from sqlmodel import Session, select

from app.core.database import engine
from app.core.tenancy_constants import DEFAULT_TENANT_ID
from app.platform.application.aiplus_identity_sync import (
    AIPLUS_CONNECTION_CODE,
    ensure_aiplus_connection,
    sync_aiplus_identities,
)
from app.platform.application.external_provisioning import provision_person
from app.platform.core.external_identity_contracts import ExternalPerson
from app.platform.core.external_identity_models import ExternalObjectBinding
from app.platform.core.identity_models import SocialClient
from app.platform.infra.aiplus_directory import AiplusUser
from app.platform.tenant_uow import PlatformTenantUnitOfWork


@contextmanager
def identity_session():
    with (
        Session(engine) as session,
        PlatformTenantUnitOfWork(session, DEFAULT_TENANT_ID),
    ):
        try:
            yield session
        finally:
            session.rollback()


class FakeAiplusClient:
    """按 username 返回预置用户，模拟 AI+ 网关。"""

    def __init__(self, users: dict[str, AiplusUser]) -> None:
        self.users = users
        self.calls: list[str] = []

    def query(self, *, username: str | None = None, **_: object) -> list[AiplusUser]:
        self.calls.append(username or "")
        if not username and _.get("name"):
            return [
                user
                for user in self.users.values()
                if user.name == _["name"]
            ]
        if username and username in self.users:
            return [self.users[username]]
        return []

    def search(self, keyword: str, **_: object) -> list[AiplusUser]:
        return [user for user in self.users.values() if user.email == keyword.lower()]


def oa_connection(session: Session) -> SocialClient:
    code = f"oa-{uuid.uuid4().hex[:8]}"
    connection = SocialClient(
        tenant_id=DEFAULT_TENANT_ID,
        code=code,
        name="OA test",
        protocol="oidc",
        social_type="keycloak",
        client_id="oa-client",
        issuer=f"https://oa.example.com/{uuid.uuid4().hex}",
        required_source="OA",
        login_enabled=True,
        sync_enabled=True,
    )
    session.add(connection)
    session.flush()
    return connection


def seed_oa_binding(
    session: Session, connection: SocialClient, username: str, email: str
) -> uuid.UUID:
    subject = uuid.uuid4().hex
    result = provision_person(
        session,
        connection,
        ExternalPerson(
            external_id=subject,
            subject=subject,
            email=email,
            username=username,
            display_name=username.title(),
            source="OA",
            user_no=f"EMP-{username}",
        ),
        allow_create=True,
    )
    binding = session.exec(
        select(ExternalObjectBinding).where(
            ExternalObjectBinding.connection_id == connection.id,
            ExternalObjectBinding.object_type == "user",
        )
    ).one()
    binding.external_username = username
    session.add(binding)
    session.flush()
    return result.user.id


def aiplus_user(username: str, email: str) -> AiplusUser:
    return AiplusUser(
        user_id="2069970981819052033",
        name=username.title(),
        username=username,
        email=email,
        phone=None,
        main_post_name=None,
        main_dept_id=None,
        dept_path=("测试公司", "测试部门"),
    )


def test_sync_writes_aiplus_binding_for_matched_username(db: Session) -> None:
    assert db is not None
    with identity_session() as session:
        oa = oa_connection(session)
        user_id = seed_oa_binding(session, oa, "zhangsan", f"zhangsan-{uuid.uuid4().hex[:8]}@example.com")
        ensure_aiplus_connection(
            session,
            tenant_id=DEFAULT_TENANT_ID,
            base_url="http://aiplus.test",
            agent_id="tester",
            agent_secret="secret-value",
            aiplus_tenant_id=1,
        )
        report = sync_aiplus_identities(
            session,
            tenant_id=DEFAULT_TENANT_ID,
            aiplus_client=FakeAiplusClient(
                {"zhangsan": aiplus_user("zhangsan", f"zhangsan-{uuid.uuid4().hex[:8]}@example.com")}
            ),
            source_connection_code=oa.code,
            commit=False,
        )
        assert report.linked == 1
        assert report.not_found == 0
        connection = session.exec(
            select(SocialClient).where(SocialClient.code == AIPLUS_CONNECTION_CODE)
        ).one()
        binding = session.exec(
            select(ExternalObjectBinding).where(
                ExternalObjectBinding.connection_id == connection.id,
                ExternalObjectBinding.object_type == "user",
            )
        ).one()
        assert binding.external_id == "2069970981819052033"
        assert binding.internal_id == user_id
        assert binding.status == "linked"
        assert binding.source_managed is False
        assert binding.user_no == "EMP-zhangsan"


def test_sync_marks_unresolved_without_creating_user(db: Session) -> None:
    assert db is not None
    with identity_session() as session:
        oa = oa_connection(session)
        user_id = seed_oa_binding(session, oa, "missing", f"missing-{uuid.uuid4().hex[:8]}@example.com")
        ensure_aiplus_connection(
            session,
            tenant_id=DEFAULT_TENANT_ID,
            base_url="http://aiplus.test",
            agent_id="tester",
            agent_secret="secret-value",
            aiplus_tenant_id=1,
        )
        report = sync_aiplus_identities(
            session,
            tenant_id=DEFAULT_TENANT_ID,
            aiplus_client=FakeAiplusClient({}),
            source_connection_code=oa.code,
            commit=False,
        )
        assert report.not_found == 1
        assert report.linked == 0
        connection = session.exec(
            select(SocialClient).where(SocialClient.code == AIPLUS_CONNECTION_CODE)
        ).one()
        binding = session.exec(
            select(ExternalObjectBinding).where(
                ExternalObjectBinding.connection_id == connection.id,
                ExternalObjectBinding.object_type == "user",
            )
        ).one()
        assert binding.status == "unlinked"
        assert binding.reason_code == "AIPLUS_USER_NOT_FOUND"
        assert binding.internal_id == user_id
        assert binding.external_id.startswith("unresolved:")


def test_sync_is_idempotent(db: Session) -> None:
    assert db is not None
    with identity_session() as session:
        oa = oa_connection(session)
        seed_oa_binding(session, oa, "lisi", f"lisi-{uuid.uuid4().hex[:8]}@example.com")
        ensure_aiplus_connection(
            session,
            tenant_id=DEFAULT_TENANT_ID,
            base_url="http://aiplus.test",
            agent_id="tester",
            agent_secret="secret-value",
            aiplus_tenant_id=1,
        )
        client = FakeAiplusClient({"lisi": aiplus_user("lisi", f"lisi-{uuid.uuid4().hex[:8]}@example.com")})
        first = sync_aiplus_identities(
            session,
            tenant_id=DEFAULT_TENANT_ID,
            aiplus_client=client,
            source_connection_code=oa.code,
            commit=False,
        )
        second = sync_aiplus_identities(
            session,
            tenant_id=DEFAULT_TENANT_ID,
            aiplus_client=client,
            source_connection_code=oa.code,
            commit=False,
        )
        assert first.linked == 1
        assert second.already_linked == 1
        assert second.linked == 0


def test_sync_picks_exact_username_when_query_returns_prefix_matches(
    db: Session,
) -> None:
    """AI+ 的 username 查询是模糊匹配，会带出 zhangchengkai 这类前缀命中。"""
    assert db is not None
    with identity_session() as session:
        oa = oa_connection(session)
        seed_oa_binding(session, oa, "chengkai", "chengkai@example.com")
        ensure_aiplus_connection(
            session,
            tenant_id=DEFAULT_TENANT_ID,
            base_url="http://aiplus.test",
            agent_id="tester",
            agent_secret="secret-value",
            aiplus_tenant_id=1,
        )
        client = FakeAiplusClient(
            {
                "chengkai": aiplus_user("chengkai", "chengkai@example.com"),
                "zhangchengkai": aiplus_user(
                    "zhangchengkai", "zhangchengkai@example.com"
                ),
            }
        )
        client.query = lambda **kw: [  # type: ignore[method-assign]
            client.users["chengkai"],
            client.users["zhangchengkai"],
        ]
        report = sync_aiplus_identities(
            session,
            tenant_id=DEFAULT_TENANT_ID,
            aiplus_client=client,
            source_connection_code=oa.code,
            commit=False,
        )
        assert report.linked == 1
        assert report.not_found == 0


def test_sync_retries_unlinked_and_replaces_placeholder(db: Session) -> None:
    """首次未命中的用户再次同步时应被重试，且不留下两条 binding。"""
    assert db is not None
    with identity_session() as session:
        oa = oa_connection(session)
        email = f"retry-{uuid.uuid4().hex[:8]}@example.com"
        seed_oa_binding(session, oa, "retryuser", email)
        ensure_aiplus_connection(
            session,
            tenant_id=DEFAULT_TENANT_ID,
            base_url="http://aiplus.test",
            agent_id="tester",
            agent_secret="{{SECRET_jh9j3x1v}}",
            aiplus_tenant_id=1,
        )
        first = sync_aiplus_identities(
            session,
            tenant_id=DEFAULT_TENANT_ID,
            aiplus_client=FakeAiplusClient({}),
            source_connection_code=oa.code,
            commit=False,
        )
        assert first.not_found == 1

        second = sync_aiplus_identities(
            session,
            tenant_id=DEFAULT_TENANT_ID,
            aiplus_client=FakeAiplusClient(
                {"retryuser": aiplus_user("retryuser", email)}
            ),
            source_connection_code=oa.code,
            commit=False,
        )
        assert second.linked == 1
        assert second.already_linked == 0
        connection = session.exec(
            select(SocialClient).where(SocialClient.code == AIPLUS_CONNECTION_CODE)
        ).one()
        rows = session.exec(
            select(ExternalObjectBinding).where(
                ExternalObjectBinding.connection_id == connection.id,
                ExternalObjectBinding.object_type == "user",
            )
        ).all()
        assert len(rows) == 1
        assert rows[0].status == "linked"
        assert rows[0].external_id == "2069970981819052033"


def test_sync_falls_back_to_unique_full_name(db: Session) -> None:
    """username/email 都查不到时，用姓名唯一命中兜底（真实案例：username=d）。"""
    assert db is not None
    with identity_session() as session:
        oa = oa_connection(session)
        seed_oa_binding(session, oa, "d", "d@lgdg.cc")
        ensure_aiplus_connection(
            session,
            tenant_id=DEFAULT_TENANT_ID,
            base_url="http://aiplus.test",
            agent_id="tester",
            agent_secret="secret-value",
            aiplus_tenant_id=1,
        )
        target = AiplusUser(
            user_id="2069970982708244482",
            name="D",
            username="d",
            email="d@lgdg.cc",
            phone=None,
            main_post_name=None,
            main_dept_id=None,
            dept_path=("测试公司", "测试部门"),
        )
        client = FakeAiplusClient({})
        client.query = lambda **kw: (  # type: ignore[method-assign]
            [target] if kw.get("name") else []
        )
        client.search = lambda keyword, **_: []  # type: ignore[method-assign]
        report = sync_aiplus_identities(
            session,
            tenant_id=DEFAULT_TENANT_ID,
            aiplus_client=client,
            source_connection_code=oa.code,
            commit=False,
        )
        assert report.linked == 1
        assert report.not_found == 0


def test_clean_display_name_strips_oa_suffix() -> None:
    from app.platform.application.aiplus_identity_sync import _clean_display_name

    assert _clean_display_name("邓颖 -") == "邓颖"
    assert _clean_display_name("邓颖") == "邓颖"
    assert _clean_display_name("  邓颖 -  ") == "邓颖"
