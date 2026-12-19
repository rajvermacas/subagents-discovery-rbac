"""Custom HTTP routes mounted on the Agent Server (see docs/api-contract.md).

Custom routes bypass the server's auth handler, so `/catalog` verifies the
token itself. `/dev/*` is the local identity provider and exists only for
development.
"""

import jwt
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from rbac_agents.catalog import MODELS, TOOLS
from rbac_agents.identity import DEV_USERS, mint, verify


def _user_json(user) -> dict:
    return {"id": user.id, "name": user.name, "roles": list(user.roles)}


async def dev_users(request: Request) -> JSONResponse:
    return JSONResponse([_user_json(u) for u in DEV_USERS.values()])


async def dev_login(request: Request) -> JSONResponse:
    try:
        body = await request.json()
    except ValueError:
        return JSONResponse({"detail": "body must be JSON"}, status_code=400)
    user = DEV_USERS.get(body.get("user_id")) if isinstance(body, dict) else None
    if user is None:
        return JSONResponse({"detail": "unknown user_id"}, status_code=404)
    return JSONResponse({"access_token": mint(user.id, user.name, user.roles), "user": _user_json(user)})


async def catalog(request: Request) -> JSONResponse:
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        return JSONResponse({"detail": "Missing bearer token"}, status_code=401)
    try:
        verify(token)
    except jwt.PyJWTError as exc:
        return JSONResponse({"detail": f"Invalid token: {exc}"}, status_code=401)
    tools = [
        {"name": name, "description": t.tool.description, "required_role": t.required_role}
        for name, t in TOOLS.items()
    ]
    return JSONResponse({"tools": tools, "models": list(MODELS)})


app = Starlette(
    routes=[
        Route("/dev/users", dev_users, methods=["GET"]),
        Route("/dev/login", dev_login, methods=["POST"]),
        Route("/catalog", catalog, methods=["GET"]),
    ]
)
