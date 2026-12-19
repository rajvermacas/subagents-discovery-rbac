"""Agent Server authentication and authorization.

`authenticate` turns a verified bearer token into the request's user; roles come
only from the token. The `@auth.on` handlers enforce:

- Subagent access = owner OR shared with one of the user's roles.
- Creation/sharing rules (`catalog.validate_subagent`); owner is stamped here.
- Threads belong to their creator.
- Runs only on the user's own threads; specs are read from the stored assistant.
- Everything not explicitly handled is denied.
"""

import jwt
from langgraph_sdk import Auth

from rbac_agents.catalog import SubagentRuleError, validate_subagent
from rbac_agents.identity import verify
from rbac_agents.server_client import client_as

SUBAGENT_GRAPH = "subagent"

auth = Auth()


def _error(status: int, detail: str) -> Auth.exceptions.HTTPException:
    return Auth.exceptions.HTTPException(status_code=status, detail=detail)


@auth.authenticate
async def authenticate(authorization: str | None) -> Auth.types.MinimalUserDict:
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise _error(401, "Missing bearer token")
    try:
        user = verify(token)
    except jwt.PyJWTError as exc:
        raise _error(401, f"Invalid token: {exc}") from exc
    return {"identity": user.id, "display_name": user.name, "permissions": list(user.roles)}


def visible_to(user: Auth.types.BaseUser) -> Auth.types.FilterType:
    """Assistants the user may see and run: owned, shared with one of their roles,
    or a server-defined (system) assistant such as the orchestrator."""
    clauses = [
        {"owner": user.identity},
        {"created_by": "system"},
        *({"roles": {"$contains": role}} for role in user.permissions),
    ]
    return {"$or": clauses}


@auth.on
async def deny_by_default(ctx: Auth.types.AuthContext, value: dict) -> bool:
    raise _error(403, f"{ctx.resource}.{ctx.action} is not allowed")


# --- Assistants (subagents) -------------------------------------------------


@auth.on.assistants.create
async def create_subagent(ctx: Auth.types.AuthContext, value: Auth.types.on.assistants.create.value):
    if value.get("graph_id") != SUBAGENT_GRAPH:
        raise _error(403, f"only {SUBAGENT_GRAPH!r} assistants can be created")
    user = ctx.user
    metadata = dict(value.get("metadata") or {})
    try:
        spec = validate_subagent(tuple(user.permissions), value.get("name"), value.get("context"), metadata)
    except SubagentRuleError as exc:
        raise _error(400, str(exc)) from exc
    context = value.setdefault("context", {})
    context.clear()
    context.update(spec)
    if await _name_taken(user, value["name"]):
        raise _error(400, f"you can already see a subagent named {value['name']!r}")
    # Rewrite client metadata in place (the server keeps this dict, not the
    # `value` key), so `owner` and any extra keys cannot be forged.
    stored = value.setdefault("metadata", {})
    stored.clear()
    stored.update(owner=user.identity, roles=metadata["roles"], mode=metadata["mode"])
    # No filter is returned: client-supplied assistant_id / if_exists are
    # rejected by `routes.GuardMiddleware` (a create filter deadlocks the dev
    # server's storage process).


async def _name_taken(user: Auth.types.BaseUser, name: str) -> bool:
    client = client_as(user.identity, user.display_name, list(user.permissions))
    visible = await client.assistants.search(graph_id=SUBAGENT_GRAPH, limit=1000)
    return any(a["name"] == name for a in visible)


@auth.on.assistants.read
@auth.on.assistants.search
async def read_subagents(ctx: Auth.types.AuthContext, value: dict) -> Auth.types.FilterType:
    return visible_to(ctx.user)


@auth.on.assistants.delete
async def delete_subagent(ctx: Auth.types.AuthContext, value: dict) -> Auth.types.FilterType:
    return {"owner": ctx.user.identity}


@auth.on.assistants.update
async def update_subagent(ctx: Auth.types.AuthContext, value: dict):
    raise _error(403, "subagents cannot be edited; delete and recreate")


# --- Threads and runs -------------------------------------------------------


def _stamp_owner(metadata: dict | None, user: Auth.types.BaseUser) -> None:
    """Force `owner` to the caller, in place (the server keeps these dicts)."""
    if metadata is not None:
        metadata["owner"] = user.identity


@auth.on.threads.create
async def create_thread(ctx: Auth.types.AuthContext, value: Auth.types.on.threads.create.value):
    _stamp_owner(value.setdefault("metadata", {}), ctx.user)
    return {"owner": ctx.user.identity}


@auth.on.threads.create_run
async def create_run(ctx: Auth.types.AuthContext, value: Auth.types.on.threads.create_run.value):
    # A run with if_not_exists="create" makes its thread from the run metadata
    # and config.metadata without calling create_thread, so stamp both.
    # Run-level context/config cannot change a subagent: `make_subagent` loads
    # the spec from the stored assistant, and the orchestrator ignores both.
    _stamp_owner(value.setdefault("metadata", {}), ctx.user)
    config_metadata = ((value.get("kwargs") or {}).get("config") or {}).get("metadata")
    _stamp_owner(config_metadata, ctx.user)
    return {"owner": ctx.user.identity}


@auth.on.threads.update
async def update_thread(ctx: Auth.types.AuthContext, value: Auth.types.on.threads.update.value):
    # Metadata patches merge into the thread, so `owner` must not change.
    if value.get("metadata"):
        _stamp_owner(value["metadata"], ctx.user)
    return {"owner": ctx.user.identity}


@auth.on.threads.read
@auth.on.threads.search
@auth.on.threads.delete
async def own_threads(ctx: Auth.types.AuthContext, value: dict) -> Auth.types.FilterType:
    return {"owner": ctx.user.identity}
