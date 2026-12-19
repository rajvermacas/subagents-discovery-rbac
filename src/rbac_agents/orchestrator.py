"""Layer 2 — the orchestrator graph.

    START -> orchestrator --(tool calls?)--> run_subagents -> orchestrator
                          \--(no)--> END

On every turn the orchestrator asks the registry which subagents the
signed-in user may use and binds only those as tools, so the LLM never learns
that the others exist. `run_subagents` re-checks each call against the
registry before executing it, so a forged or hallucinated call is still denied.
"""

import asyncio

from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.runtime import Runtime

from .registry import Subagent, SubagentRegistry


def user_roles(runtime: Runtime) -> list[str]:
    """Roles of the authenticated user. No server-authenticated user means no roles."""
    user = runtime.server_info.user if runtime.server_info else None
    return list(getattr(user, "permissions", None) or []) if user else []


def _as_tool(subagent: Subagent) -> dict:
    return {
        "name": subagent.name,
        "description": subagent.description,
        "input_schema": {
            "type": "object",
            "properties": {
                "task": {"type": "string", "description": "Self-contained task for the specialist."}
            },
            "required": ["task"],
            "additionalProperties": False,
        },
    }


def _system_prompt(allowed: list[Subagent]) -> str:
    if not allowed:
        return (
            "You are a company assistant. This user has no specialist access. "
            "Politely explain that you can't help with their request."
        )
    names = "\n".join(f"- {s.name}: {s.description}" for s in allowed)
    return (
        "You are a company assistant that routes questions to specialist subagents.\n"
        f"The specialists available to this user are:\n{names}\n"
        "Delegate to the right specialist with a self-contained task, then answer "
        "the user from its result. If a request falls outside these specialists, "
        "politely say you can't help with that; do not guess or invent data."
    )


def build_orchestrator(model: BaseChatModel, registry: SubagentRegistry):
    async def orchestrator(state: MessagesState, runtime: Runtime) -> dict:
        allowed = registry.discover(user_roles(runtime))
        llm = model.bind_tools([_as_tool(s) for s in allowed]) if allowed else model
        response = await llm.ainvoke([SystemMessage(_system_prompt(allowed)), *state["messages"]])
        return {"messages": [response]}

    async def run_subagents(state: MessagesState, runtime: Runtime) -> dict:
        roles = user_roles(runtime)

        async def run(call: dict) -> ToolMessage:
            try:
                subagent = registry.authorize(call["name"], roles)
                result = await subagent.agent.ainvoke(
                    {"messages": [HumanMessage(call["args"]["task"])]}
                )
                content, status = result["messages"][-1].text, "success"
            except PermissionError as exc:
                content, status = str(exc), "error"
            return ToolMessage(content, tool_call_id=call["id"], name=call["name"], status=status)

        calls = state["messages"][-1].tool_calls
        return {"messages": await asyncio.gather(*(run(c) for c in calls))}

    def route(state: MessagesState) -> str:
        last = state["messages"][-1]
        return "run_subagents" if isinstance(last, AIMessage) and last.tool_calls else END

    builder = StateGraph(MessagesState)
    builder.add_node(orchestrator)
    builder.add_node(run_subagents)
    builder.add_edge(START, "orchestrator")
    builder.add_conditional_edges("orchestrator", route, ["run_subagents", END])
    builder.add_edge("run_subagents", "orchestrator")
    return builder.compile(name="orchestrator")
