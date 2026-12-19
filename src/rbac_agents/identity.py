"""Local identity provider: the stand-in for Microsoft Entra ID.

Issues and verifies RS256 JWTs with Entra-style claims (`oid`, `name`, `roles`).
To move to Entra, replace `verify` with validation against Entra's JWKS
(`jwt.PyJWKClient`) and Entra's issuer/audience; claim names already match.
"""

import time
from dataclasses import dataclass
from functools import cache
from pathlib import Path

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

ISSUER = "rbac-agents-dev-idp"
AUDIENCE = "rbac-agents"
USER_TOKEN_TTL = 8 * 3600
_KEY_FILE = Path(__file__).resolve().parents[2] / ".dev-keys" / "signing-key.pem"


@dataclass(frozen=True)
class User:
    id: str
    name: str
    roles: tuple[str, ...]


DEV_USERS = {
    u.id: u
    for u in (
        User("alice", "Alice", ("hr",)),
        User("bob", "Bob", ("hr",)),
        User("xavier", "Xavier", ("finance",)),
    )
}


@cache
def _private_key() -> rsa.RSAPrivateKey:
    """Load the dev signing key, creating it on first use (never committed)."""
    if not _KEY_FILE.exists():
        _KEY_FILE.parent.mkdir(exist_ok=True)
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        pem = key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
        _KEY_FILE.write_bytes(pem)
        _KEY_FILE.chmod(0o600)
    return serialization.load_pem_private_key(_KEY_FILE.read_bytes(), password=None)


def mint(user_id: str, name: str, roles: list[str] | tuple[str, ...], ttl: int = USER_TOKEN_TTL) -> str:
    now = int(time.time())
    claims = {
        "iss": ISSUER,
        "aud": AUDIENCE,
        "oid": user_id,
        "sub": user_id,
        "name": name,
        "roles": list(roles),
        "iat": now,
        "exp": now + ttl,
    }
    return jwt.encode(claims, _private_key(), algorithm="RS256")


def verify(token: str) -> User:
    """Return the user in a valid token. Raises `jwt.PyJWTError` otherwise."""
    claims = jwt.decode(
        token,
        _private_key().public_key(),
        algorithms=["RS256"],
        audience=AUDIENCE,
        issuer=ISSUER,
        options={"require": ["exp", "iat", "oid", "aud", "iss"]},
    )
    roles = claims.get("roles", [])
    if not isinstance(roles, list) or not all(isinstance(r, str) for r in roles):
        raise jwt.InvalidTokenError("roles claim must be a list of strings")
    return User(claims["oid"], claims.get("name", claims["oid"]), tuple(roles))
