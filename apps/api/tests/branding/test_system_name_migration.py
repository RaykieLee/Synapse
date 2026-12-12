"""Data selection uses SQLite; PostgreSQL scope binding is separately simulated."""

import importlib.util
import uuid
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace

import pytest
import sqlalchemy as sa

MIGRATION_PATH = (
    Path(__file__).resolve().parents[2]
    / "app/alembic/versions/f0d7c2b9e4a6_use_synapse_default_system_name.py"
)


def load_migration():
    spec = importlib.util.spec_from_file_location(
        "synapse_brand_migration", MIGRATION_PATH
    )
    assert spec and spec.loader
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    return migration


@pytest.fixture
def data():
    engine = sa.create_engine("sqlite://")
    metadata = sa.MetaData()
    tenant = sa.Table("tenant", metadata, sa.Column("id", sa.Uuid(), primary_key=True))
    setting = sa.Table(
        "systemsetting",
        metadata,
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid()),
        sa.Column("key", sa.String()),
        sa.Column("value", sa.String()),
        sa.Column("group", sa.String()),
        sa.Column("is_system", sa.Boolean()),
        sa.Column("updated_at", sa.DateTime(timezone=True)),
    )
    metadata.create_all(engine)
    tenants = [uuid.uuid4() for _ in range(6)]
    records = [
        {
            "id": uuid.uuid4(),
            "tenant_id": tenant_id,
            "key": "system.name",
            "value": "Fast Vben Admin",
            "group": "system",
            "is_system": True,
            "updated_at": datetime(2000, 1, 1, tzinfo=UTC),
        }
        for tenant_id in tenants
    ]
    records[2]["value"] = "自定义租户系统"
    records[3]["is_system"] = False
    records[4]["key"] = "unrelated.setting"
    records[5]["value"] = "Synapse"
    with engine.begin() as connection:
        connection.execute(tenant.insert(), [{"id": value} for value in tenants])
        connection.execute(setting.insert(), records)
        yield connection, setting, tenants
    engine.dispose()


def snapshot(connection, setting):
    return {
        row["id"]: dict(row)
        for row in connection.execute(sa.select(setting)).mappings()
    }


def test_only_legacy_defaults_change_with_idempotency_and_safe_downgrade(
    data, monkeypatch
) -> None:
    connection, setting, tenants = data
    migration = load_migration()
    monkeypatch.setattr(migration.op, "get_bind", lambda: connection)
    before = snapshot(connection, setting)

    migration.upgrade()

    after = snapshot(connection, setting)
    changed = [row for row in after.values() if row != before[row["id"]]]
    assert len(changed) == 2
    assert {row["tenant_id"] for row in changed} == set(tenants[:2])
    assert all(row["value"] == "Synapse" for row in changed)
    for row in changed:
        previous = before[row["id"]]
        assert {
            key: value
            for key, value in row.items()
            if key not in {"value", "updated_at"}
        } == {
            key: value
            for key, value in previous.items()
            if key not in {"value", "updated_at"}
        }
    migration.upgrade()
    assert snapshot(connection, setting) == after
    migration.downgrade()
    assert snapshot(connection, setting) == after


@pytest.mark.parametrize("initial_scope", [None, "existing-parent-tenant"])
def test_postgres_scope_is_bound_per_tenant_and_restored(
    data, monkeypatch, initial_scope
) -> None:
    connection, setting, tenants = data
    migration = load_migration()
    bound_scopes = []
    update_scopes = []

    class ScopedConnection:
        dialect = SimpleNamespace(name="postgresql")
        current_scope = initial_scope

        def scalar(self, statement):
            assert "current_setting('app.tenant_id'" in str(statement)
            return self.current_scope

        def scalars(self, statement):
            return connection.scalars(statement)

        def execute(self, statement, parameters=None):
            if isinstance(statement, sa.sql.elements.TextClause):
                assert "set_config('app.tenant_id'" in str(statement)
                self.current_scope = parameters["tenant_id"]
                bound_scopes.append(self.current_scope)
                return None
            update_scopes.append(self.current_scope)
            return connection.execute(statement)

    scoped = ScopedConnection()
    monkeypatch.setattr(migration.op, "get_bind", lambda: scoped)
    migration.upgrade()
    expected = [str(tenant_id) for tenant_id in tenants]
    assert update_scopes == expected
    assert bound_scopes == [*expected, initial_scope or ""]
    assert scoped.current_scope == (initial_scope or "")
    assert (
        sum(row["value"] == "Synapse" for row in snapshot(connection, setting).values())
        == 3
    )
