import base64
import hashlib
import hmac

from cryptography.fernet import Fernet

from app.core.config import settings


def _cipher() -> Fernet:
    digest = hmac.digest(
        settings.SECRET_KEY.encode(), b"synapse:agent-run-key:v1", hashlib.sha256
    )
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_run_key(key: str) -> str:
    return _cipher().encrypt(key.encode()).decode()


def decrypt_run_key(ciphertext: str) -> str:
    return _cipher().decrypt(ciphertext.encode()).decode()
