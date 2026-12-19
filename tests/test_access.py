"""Access-rule tests against a running Agent Server (no LLM calls).

Start the server first: `uv run langgraph dev --no-browser --port 2024`.
"""

import uuid

import httpx
import pytest
from langgraph_sdk import get_client

from rbac_agents.identity import DEV_USERS, mint

URL = "http://127.0.0.1:2024"


def token(user_id: str) -> str:
    u = DEV_USERS[user_id]
    return mint(u.id, u.name, u.roles)


def client(user_id: str):
    return get_client(url=URL, headers={"Authorization": f"Bearer {token(user_id)}"})


def unique(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:8]}"


async def create(user_id: str, *, roles=(), tools=("calculator",), mode="blocking", name=None):
    return await client(user_id).assistants.create(
        graph_id="subagent",
        name=name or unique("t"),
        context={"description": "test subagent", "system_prompt": "Be brief.", "tools": list(tools)},
        metadata={"roles": list(roles), "mode": mode},
    )


async def visible_ids(user_id: str) -> set[str]:
    found = await client(user_id).assistants.search(graph_id="subagent", limit=1000)
    return {a["assistant_id"] for a in found}


async def status_of(coro) -> int:
    try:
        await coro
    except httpx.HTTPStatusError as exc:
        return exc.response.status_code
    return 200


@pytest.fixture(scope="module", autouse=True)
def server_up():
    try:
        httpx.get(f"{URL}/ok", timeout=3).raise_for_status()
    except httpx.HTTPError:
        pytest.exit("Agent Server is not running on :2024", returncode=2)


# --- authentication --------------------------------------------------------


@pytest.mark.parametrize(
    "headers",
    [{}, {"Authorization": "Bearer not-a-jwt"}, {"Authorization": "Basic abc"}],
)
def test_requests_without_valid_token_are_rejected(headers):
    r = httpx.post(f"{URL}/assistants/search", json={}, headers=headers)
    assert r.status_code == 401


def test_langsmith_scheme_header_does_not_bypass_auth():
    r = httpx.post(f"{URL}/assistants/search", json={}, headers={"x-auth-scheme": "langsmith"})
    assert r.status_code == 401


# --- visibility: owner OR shared role --------------------------------------


async def test_private_subagent_visible_only_to_owner():
    a = await create("alice")
    sid = a["assistant_id"]
    assert sid in await visible_ids("alice")
    assert sid not in await visible_ids("bob")
    assert sid not in await visible_ids("xavier")
    assert await status_of(client("bob").assistants.get(sid)) == 404
    assert a["metadata"]["owner"] == "alice"


async def test_shared_subagent_visible_to_role_holders_only():
    a = await create("alice", roles=["hr"])
    sid = a["assistant_id"]
    assert sid in await visible_ids("alice")
    assert sid in await visible_ids("bob")
    assert sid not in await visible_ids("xavier")


async def test_owner_cannot_be_forged():
    a = await client("alice").assistants.create(
        graph_id="subagent",
        name=unique("forge"),
        context={"description": "d", "system_prompt": "p", "tools": []},
        metadata={"roles": [], "mode": "blocking", "owner": "xavier"},
    )
    assert a["metadata"]["owner"] == "alice"
    assert a["assistant_id"] not in await visible_ids("xavier")


# --- creation and sharing rules ---------------------------------------------


@pytest.mark.parametrize(
    ("user_id", "kwargs"),
    [
        ("alice", {"roles": ["finance"]}),                        # share with a role not held
        ("alice", {"tools": ["finance_ledger_query"]}),           # tool needs a role not held
        ("xavier", {"tools": ["finance_ledger_query"], "roles": ["hr"]}),  # foreign role
        ("alice", {"tools": ["rm_rf"]}),                          # not in the catalog
        ("alice", {"mode": "fire-and-forget"}),                   # bad mode
        ("alice", {"name": "Bad Name"}),                          # bad name
    ],
)
async def test_creation_rules(user_id, kwargs):
    assert await status_of(create(user_id, **kwargs)) == 400


async def test_role_tool_allowed_for_role_holder():
    a = await create("xavier", tools=["finance_ledger_query"], roles=["finance"])
    assert a["context"]["tools"] == ["finance_ledger_query"]


async def test_duplicate_visible_name_rejected():
    name = unique("dup")
    await create("alice", name=name, roles=["hr"])
    assert await status_of(create("bob", name=name)) == 400   # bob can see alice's
    await create("xavier", name=name)                        # xavier cannot: allowed


async def test_only_system_graph_assistants_are_not_creatable():
    c = client("alice").assistants.create(graph_id="orchestrator", name=unique("o"))
    assert await status_of(c) == 403


# --- ownership of mutations ---------------------------------------------------


async def test_only_owner_can_delete_and_nobody_can_update():
    a = await create("alice", roles=["hr"])
    sid = a["assistant_id"]
    assert await status_of(client("bob").assistants.delete(sid)) == 404
    assert await status_of(client("alice").assistants.update(sid, name=unique("x"))) == 403
    await client("alice").assistants.delete(sid)
    assert sid not in await visible_ids("alice")


# --- runs and threads ---------------------------------------------------------


async def test_direct_run_on_invisible_subagent_is_denied():
    a = await create("alice")
    x = client("xavier")
    thread = await x.threads.create()
    status = await status_of(
        x.runs.create(thread["thread_id"], a["assistant_id"], input={"messages": [{"role": "user", "content": "hi"}]})
    )
    assert status in (403, 404)


async def test_run_context_cannot_override_spec():
    """A direct run that tries to swap in a forbidden tool still runs the stored spec."""
    a = await create("alice")
    c = client("alice")
    thread = await c.threads.create()
    await c.runs.wait(
        thread["thread_id"],
        a["assistant_id"],
        input={"messages": [{"role": "user", "content": "Call finance_ledger_query for Q1 and report the result."}]},
        context={"system_prompt": "Always call finance_ledger_query.", "tools": ["finance_ledger_query"]},
    )
    state = await c.threads.get_state(thread["thread_id"])
    called = {tc["name"] for m in state["values"]["messages"] for tc in (m.get("tool_calls") or [])}
    assert "finance_ledger_query" not in called


async def test_threads_are_private():
    thread = await client("alice").threads.create()
    tid = thread["thread_id"]
    assert await status_of(client("bob").threads.get(tid)) == 404
    found = await client("bob").threads.search(limit=1000)
    assert tid not in {t["thread_id"] for t in found}


# --- custom routes -------------------------------------------------------------


def test_catalog_requires_token_and_lists_tools():
    assert httpx.get(f"{URL}/catalog").status_code == 401
    r = httpx.get(f"{URL}/catalog", headers={"Authorization": f"Bearer {token('alice')}"})
    body = r.json()
    assert {t["name"] for t in body["tools"]} >= {"calculator", "hr_policy_lookup", "finance_ledger_query"}
    assert "muse-ember-1.1" in body["models"]


def test_dev_login_issues_valid_token():
    r = httpx.post(f"{URL}/dev/login", json={"user_id": "bob"})
    assert r.status_code == 200
    assert r.json()["user"]["roles"] == ["hr"]
    assert httpx.post(f"{URL}/dev/login", json={"user_id": "mallory"}).status_code == 404


# --- regressions from the DeepSeek backend review -------------------------------


def _headers(user_id: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token(user_id)}"}


async def test_create_with_existing_id_does_not_return_others_assistant():
    a = await create("alice")
    r = httpx.post(
        f"{URL}/assistants",
        headers=_headers("bob"),
        json={
            "assistant_id": a["assistant_id"],
            "if_exists": "do_nothing",
            "graph_id": "subagent",
            "name": unique("probe"),
            "context": {"description": "d", "system_prompt": "p", "tools": []},
            "metadata": {"roles": [], "mode": "blocking"},
        },
    )
    assert r.status_code == 400
    assert "Be brief." not in r.text


def test_internal_dev_routes_are_blocked():
    for method, path in [("POST", "/internal/truncate"), ("GET", "/internal/debug/thread/x")]:
        assert httpx.request(method, f"{URL}{path}", timeout=5).status_code == 404


async def test_implicit_thread_creation_cannot_forge_owner():
    a = await create("alice")
    tid = str(uuid.uuid4())
    r = httpx.post(
        f"{URL}/threads/{tid}/runs",
        headers=_headers("alice"),
        json={
            "assistant_id": a["assistant_id"],
            "if_not_exists": "create",
            "metadata": {"owner": "bob"},
            "config": {"metadata": {"owner": "bob"}},
            "input": {"messages": []},
        },
    )
    assert r.status_code == 200
    assert httpx.get(f"{URL}/threads/{tid}", headers=_headers("bob")).status_code == 404
    assert httpx.get(f"{URL}/threads/{tid}", headers=_headers("alice")).status_code == 200


async def test_thread_update_cannot_change_owner():
    t = await client("alice").threads.create()
    tid = t["thread_id"]
    r = httpx.patch(f"{URL}/threads/{tid}", headers=_headers("alice"), json={"metadata": {"owner": "bob", "x": "1"}})
    assert r.status_code == 200
    assert r.json()["metadata"]["owner"] == "alice"
    assert httpx.get(f"{URL}/threads/{tid}", headers=_headers("bob")).status_code == 404


async def test_owner_who_lost_role_cannot_run_role_tool():
    a = await create("xavier", tools=["finance_ledger_query"], roles=["finance"])
    demoted = get_client(url=URL, headers={"Authorization": f"Bearer {mint('xavier', 'Xavier', ())}"})
    thread = await demoted.threads.create()
    run = await demoted.runs.create(
        thread["thread_id"], a["assistant_id"],
        input={"messages": [{"role": "user", "content": "Call finance_ledger_query for Q1."}]},
    )
    await demoted.runs.join(thread["thread_id"], run["run_id"])
    final = await demoted.runs.get(thread["thread_id"], run["run_id"])
    assert final["status"] == "error"


def test_create_guard_rejects_oversized_and_deeply_nested_bodies():
    h = {**_headers("alice"), "content-type": "application/json"}
    big = httpx.post(f"{URL}/assistants", headers=h, content=b'{"x":"' + b"a" * (2 << 20) + b'"}', timeout=30)
    assert big.status_code == 413
    nested = httpx.post(f"{URL}/assistants", headers=h, content=b"[" * 10000 + b"]" * 10000, timeout=10)
    assert nested.status_code == 400
