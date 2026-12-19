"""Access-rule tests for async subagents (one real deep-agent run per module).

The async subagent is launched by Alice through the orchestrator; the resulting
background task thread and run are then probed by Xavier (finance) and Bob (hr).
Requires the Agent Server on :2024 and a live OpenCode Go key.
"""

import asyncio
import re

import httpx
import pytest

from test_access import client, create, status_of, unique

pytestmark = pytest.mark.llm

TASK_ID_RE = re.compile(r"task_id:\s*([0-9a-fA-F-]{36})")


async def status_of_bounded(coro, timeout: float = 60.0):
    try:
        await asyncio.wait_for(coro, timeout=timeout)
    except httpx.HTTPStatusError as exc:
        return exc.response.status_code
    except TimeoutError:
        return 200  # request was authorized and kept streaming/waiting
    return 200


@pytest.fixture(scope="module")
async def async_task():
    alice = client("alice")
    name = unique("async-hr")
    assistant = await create(
        "alice",
        name=name,
        roles=[],  # private: nobody but Alice
        tools=["hr_policy_lookup"],
        mode="async",
    )
    assert assistant["metadata"]["mode"] == "async"
    assert assistant["metadata"]["owner"] == "alice"

    parent_thread = await alice.threads.create()
    parent_tid = parent_thread["thread_id"]
    prompt = (
        f"Use the async subagent named '{name}' to start a background task that looks up "
        "the HR leave policy. Call start_async_task with subagent_type exactly "
        f"'{name}'. Do not look the policy up yourself after delegating."
    )
    await asyncio.wait_for(
        alice.runs.wait(
            parent_tid,
            "orchestrator",
            input={"messages": [{"role": "user", "content": prompt}]},
        ),
        timeout=240,
    )

    # Find the background task's thread through Alice's threads.search metadata
    # (subagent_name / parent_thread_id), falling back to the tool result/state.
    task_tid = None
    for _ in range(20):
        found = await alice.threads.search(limit=1000)
        for t in found:
            md = t.get("metadata") or {}
            if md.get("subagent_name") == name and md.get("parent_thread_id") == parent_tid:
                task_tid = t["thread_id"]
                break
        if task_tid:
            break
        await asyncio.sleep(0.5)

    state = await alice.threads.get_state(parent_tid)
    values = state.get("values") or {}
    if not task_tid:
        for tid in (values.get("async_tasks") or {}):
            task_tid = tid
            break
    if not task_tid:
        for msg in reversed(values.get("messages") or []):
            m = TASK_ID_RE.search(str(msg.get("content", "")))
            if m:
                task_tid = m.group(1)
                break

    assert task_tid, f"deep agent did not start async subagent {name!r}: {values.get('messages')}"

    task_thread = await alice.threads.get(task_tid)
    md = task_thread.get("metadata") or {}
    assert md.get("subagent_name") == name
    assert md.get("parent_thread_id") == parent_tid
    assert md.get("owner") == "alice"

    runs = await alice.runs.list(task_tid, limit=10)
    assert runs, "async task thread has no run"
    task_run_id = runs[0]["run_id"]

    return {
        "assistant_id": assistant["assistant_id"],
        "name": name,
        "parent_tid": parent_tid,
        "task_tid": task_tid,
        "task_run_id": task_run_id,
    }


async def test_xavier_cannot_read_async_task_thread(async_task):
    x = client("xavier")
    task_tid = async_task["task_tid"]
    assert await status_of(x.threads.get(task_tid)) == 404
    found = await x.threads.search(limit=1000)
    assert task_tid not in {t["thread_id"] for t in found}
    assert await status_of(x.threads.get_state(task_tid)) in (403, 404)
    status = await status_of(
        x.runs.create(
            task_tid,
            "orchestrator",
            input={"messages": [{"role": "user", "content": "read the secret task"}]},
        )
    )
    assert status in (403, 404)


async def test_xavier_cannot_cancel_or_stream_async_task_run(async_task):
    x = client("xavier")
    task_tid = async_task["task_tid"]
    run_id = async_task["task_run_id"]
    assert await status_of(x.runs.get(task_tid, run_id)) in (403, 404)
    assert await status_of(x.runs.cancel(task_tid, run_id)) in (403, 404)
    assert await status_of_bounded(x.runs.join(task_tid, run_id)) in (403, 404)


async def test_bob_cannot_read_alices_private_async_task_thread(async_task):
    bob = client("bob")
    task_tid = async_task["task_tid"]
    assert await status_of(bob.threads.get(task_tid)) == 404
    found = await bob.threads.search(limit=1000)
    assert task_tid not in {t["thread_id"] for t in found}
    assert await status_of(bob.threads.get_state(task_tid)) in (403, 404)
