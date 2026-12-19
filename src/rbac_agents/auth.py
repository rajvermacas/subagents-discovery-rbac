"""Layer 1 — Agent Server authentication.

Every HTTP request to the server passes through `authenticate`. It verifies the
bearer JWT and returns the user's roles as `permissions`; the server then makes
that user available to graphs at `runtime.server_info.user`. Roles therefore
come only from a verified token, never from request input.

To move to a real IdP (Keycloak, Auth0, Okta, Entra...), replace the
`jwt.decode` call with verification against the IdP's JWKS and map its roles
claim into `permissions`. Nothing downstream changes.
"""

import os

import jwt
from langgraph_sdk import Auth

ISSUER = "rbac-agents-dev"
AUDIENCE = "rbac-agents"

auth = Auth()


def _unauthorized(detail: str) -> Auth.exceptions.HTTPException:
    return Auth.exceptions.HTTPException(status_code=401, detail=detail)


@auth.authenticate
async def authenticate(authorization: str | None) -> Auth.types.MinimalUserDict:
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise _unauthorized("Missing bearer token")
    try:
        claims = jwt.decode(
            token,
            os.environ["JWT_SECRET"],
            algorithms=["HS256"],
            audience=AUDIENCE,
            issuer=ISSUER,
            options={"require": ["exp", "sub", "aud", "iss"]},
        )
    except jwt.PyJWTError as exc:
        raise _unauthorized(f"Invalid token: {exc}") from exc

    roles = claims.get("roles", [])
    if not isinstance(roles, list) or not all(isinstance(r, str) for r in roles):
        raise _unauthorized("Invalid roles claim")
    return {
        "identity": claims["sub"],
        "display_name": claims.get("name", claims["sub"]),
        "permissions": roles,
    }


@auth.on.threads
async def owner_only(ctx: Auth.types.AuthContext, value: dict) -> dict:
    """Users can only create, read, and run their own threads."""
    owner = {"owner": ctx.user.identity}
    value.setdefault("metadata", {}).update(owner)
    return owner
