from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi import HTTPException

from app.modules.gateway.domain.crypto import hash_api_key
from app.modules.gateway.infrastructure.database import gateway_tenant_session
from app.modules.gateway.infrastructure.models import ApiKey
from app.modules.gateway.interfaces.openai_routes import _reserve_tokens
from app.modules.gateway.public_api.notification import credential
from tests.modules.test_agentscope_decisions import setup_workspace


def test_locked_budget(client):
    ws, *_ = setup_workspace(client)
    hashed = hash_api_key(credential(ws.tenant_id, ws.workspace_id))

    def get(db):
        return db.query(ApiKey).filter_by(key_hash=hashed).one()

    with gateway_tenant_session(ws.tenant_id) as db:
        key = get(db)
        key.token_quota_monthly = 1200
        key.budget_month = "2000-01"
        key.reserved_monthly = 1200
        db.commit()

    def charge(_):
        with gateway_tenant_session(ws.tenant_id) as db:
            try:
                _reserve_tokens(
                    db,
                    get(db),
                    {
                        "messages": [{"role": "user", "content": "ok"}],
                        "max_tokens": 1000,
                    },
                )
                return 200
            except HTTPException as exc:
                return exc.status_code

    with ThreadPoolExecutor(6) as pool:
        assert sorted(pool.map(charge, range(6))) == [200] + [429] * 5
    with gateway_tenant_session(ws.tenant_id) as db:
        key = get(db)
        assert 1000 < key.reserved_monthly <= 1200 and key.budget_month != "2000-01"
        with pytest.raises(HTTPException) as e:
            _reserve_tokens(db, key, {"messages": []})
        assert e.value.status_code == 422


def test_receipt(client):
    from app.modules.gateway.interfaces.openai_routes import _settle

    ws, *_ = setup_workspace(client)
    tenant = ws.tenant_id
    hashed = hash_api_key(credential(tenant, ws.workspace_id))

    def key(db):
        return db.query(ApiKey).filter_by(key_hash=hashed).one()

    def reserve():
        with gateway_tenant_session(tenant) as db:
            return _reserve_tokens(
                db,
                key(db),
                {"messages": [{"role": "user", "content": "ok"}], "max_tokens": 100},
            )

    a = reserve()
    with ThreadPoolExecutor(4) as pool:
        assert sum(pool.map(lambda _: _settle(tenant, a, 42), range(4))) == 1
    b = reserve()
    assert _settle(tenant, b, 0)
    with gateway_tenant_session(tenant) as db:
        assert key(db).reserved_monthly == 42
    late = reserve()
    with gateway_tenant_session(tenant) as db:
        k = key(db)
        assert k.reserved_monthly > 42
        k.budget_month = "2100-01"
        k.reserved_monthly = 10
        db.commit()
    assert _settle(tenant, late, 23)
    with gateway_tenant_session(tenant) as db:
        assert key(db).reserved_monthly == 10
