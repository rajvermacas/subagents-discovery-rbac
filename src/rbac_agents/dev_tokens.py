"""Mint signed JWTs for local demo users. Stands in for a real identity provider.

    uv run python -m rbac_agents.dev_tokens alice
"""

import os
import sys
import time

import jwt

from .auth import AUDIENCE, ISSUER

DEMO_USERS = {
    "alice": ["employee", "hr"],
    "bob": ["employee", "finance"],
    "carol": ["employee", "devops"],
    "dave": ["employee"],
}


def mint_token(user: str, roles: list[str], secret: str, ttl_seconds: int = 3600) -> str:
    now = int(time.time())
    claims = {
        "sub": user, "name": user.title(), "roles": roles,
        "iss": ISSUER, "aud": AUDIENCE, "iat": now, "exp": now + ttl_seconds,
    }
    return jwt.encode(claims, secret, algorithm="HS256")


def demo_token(user: str) -> str:
    return mint_token(user, DEMO_USERS[user], os.environ["JWT_SECRET"])


if __name__ == "__main__":
    if len(sys.argv) != 2 or sys.argv[1] not in DEMO_USERS:
        sys.exit(f"usage: python -m rbac_agents.dev_tokens {{{'|'.join(DEMO_USERS)}}}")
    print(demo_token(sys.argv[1]))
