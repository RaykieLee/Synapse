import os
import secrets
from contextlib import contextmanager

from sqlalchemy.engine import make_url
from sqlmodel import create_engine

from app.core.config import settings
from app.platform.provision_db_roles import provision_runtime_role


@contextmanager
def identity_runtime_engine():
    username = "synapse_identity_runtime_check"
    password = secrets.token_urlsafe(32)
    previous_username = os.environ.get("APP_RUNTIME_DB_USER")
    previous_password = os.environ.get("APP_RUNTIME_DB_PASSWORD")
    os.environ["APP_RUNTIME_DB_USER"] = username
    os.environ["APP_RUNTIME_DB_PASSWORD"] = password
    try:
        provision_runtime_role()
        runtime_engine = create_engine(
            make_url(str(settings.SQLALCHEMY_DATABASE_URI)).set(
                username=username, password=password
            )
        )
        try:
            yield runtime_engine
        finally:
            runtime_engine.dispose()
    finally:
        for key, previous in (
            ("APP_RUNTIME_DB_USER", previous_username),
            ("APP_RUNTIME_DB_PASSWORD", previous_password),
        ):
            if previous is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = previous
