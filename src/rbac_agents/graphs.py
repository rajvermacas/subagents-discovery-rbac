"""Graph factories. The Agent Server calls these on every request that needs a
graph, so each run is built for the requesting user from the current data.

- `orchestrator`: a deep agent whose subagents are exactly those visible to the
  user (owned or shared with one of their roles), loaded fresh on every run.
- `subagent`: runs one stored subagent spec (its assistant's context). Used
  directly by `assistant_id` and as the target of async subagent tasks.
"""

from collections.abc import Iterable

from deepagents import (
    AsyncSubAgent,
    GeneralPurposeSubagentProfile,
    HarnessProfile,
    SubAgent,
    create_deep_agent,
    register_harness_profile,
)
from langchain.agents import create_agent
from langchain_core.runnables import RunnableConfig
from langgraph_sdk.runtime import ServerRuntime

from rbac_agents.auth import SUBAGENT_GRAPH
from rbac_agents.catalog import DEFAULT_MODEL, TOOLS, SubagentRuleError, tools_for
from rbac_agents.llm import chat_model
from rbac_agents.server_client import auth_headers, client_as

# The deep agent may delegate only to the user's subagents: drop deepagents'
# built-in general-purpose subagent (all our models are ChatOpenAI instances).
register_harness_profile(
    "openai", HarnessProfile(general_purpose_subagent=GeneralPurposeSubagentProfile(enabled=False))
)

ORCHESTRATOR_PROMPT = """You are the user's assistant. Delegate work to the subagents \
available to you when their description fits the request. If no subagent fits, say so \
plainly and answer only from general knowledge; never claim access to data or tools you \
do not have."""


def _session_id(config: RunnableConfig) -> str:
    return str(config.get("configurable", {}).get("thread_id") or "no-thread")


def _unique_names(assistants: Iterable[dict]) -> Iterable[tuple[str, dict]]:
    """Names are the deep agent's handle on a subagent. Creation rejects names the
    creator can already see, but concurrent creates (the check runs before the
    server stores the record) or a later share can still collide. Suffix
    collisions with the id's tail (ids are time-ordered: the head is shared)."""
    seen: set[str] = set()
    for a in assistants:
        name = a["name"]
        if name in seen:
            name = f"{name}-{a['assistant_id'].replace('-', '')[-8:]}"
        seen.add(name)
        yield name, a


async def make_orchestrator(config: RunnableConfig, runtime: ServerRuntime):
    user = runtime.ensure_user()
    session = _session_id(config)
    client = client_as(user.identity, user.display_name, list(user.permissions))
    visible = await client.assistants.search(graph_id=SUBAGENT_GRAPH, limit=1000)
    owned = (a for a in visible if a["metadata"].get("owner"))  # skip the system default

    roles = list(user.permissions)
    subagents: list[SubAgent | AsyncSubAgent] = []
    for name, a in _unique_names(owned):
        spec = a["context"]
        try:
            tools = tools_for(spec["tools"], roles)
        except SubagentRuleError:
            continue  # caller's current roles no longer allow this subagent's tools
        if a["metadata"].get("mode") == "async":
            subagents.append(
                AsyncSubAgent(
                    name=name,
                    description=spec["description"],
                    graph_id=a["assistant_id"],
                    headers=auth_headers(user.identity, user.display_name, list(user.permissions)),
                )
            )
        else:
            subagents.append(
                SubAgent(
                    name=name,
                    description=spec["description"],
                    system_prompt=spec["system_prompt"],
                    model=chat_model(spec["model"], session),
                    tools=tools,
                )
            )
    return create_deep_agent(
        model=chat_model(DEFAULT_MODEL, session),
        system_prompt=ORCHESTRATOR_PROMPT,
        subagents=subagents,
    )


async def make_subagent(config: RunnableConfig, runtime: ServerRuntime):
    session = _session_id(config)
    if runtime.execution_runtime is None:
        # State reads only need the graph's shape, not a specific spec.
        return create_agent(model=chat_model(DEFAULT_MODEL, session), tools=[t.tool for t in TOOLS.values()])
    # The spec always comes from the stored assistant, never from the run, so
    # nothing a caller sends (context, config) can change prompt, model or tools.
    # Reading it as the user also re-checks that the user may use it.
    assistant_id = config.get("configurable", {}).get("assistant_id")
    if not assistant_id:
        raise ValueError("run has no assistant_id")
    user = runtime.ensure_user()
    assistant = await client_as(user.identity, user.display_name, list(user.permissions)).assistants.get(assistant_id)
    spec = assistant.get("context") or {}
    if not spec.get("system_prompt"):
        raise ValueError("this assistant has no subagent spec; run a created subagent by its assistant_id")
    try:
        tools = tools_for(spec["tools"], list(user.permissions))
    except SubagentRuleError as exc:
        raise PermissionError(str(exc)) from exc
    return create_agent(
        model=chat_model(spec["model"], session),
        tools=tools,
        system_prompt=spec["system_prompt"],
    )
