"""Agent Server entry point (referenced from langgraph.json)."""

from langchain_anthropic import ChatAnthropic

from rbac_agents.orchestrator import build_orchestrator
from rbac_agents.registry import SubagentRegistry
from rbac_agents.subagents import build_subagents

model = ChatAnthropic(
    model="claude-opus-5-5",
    max_tokens=16000,
    # If a safety classifier declines a request, the API retries it on a
    # suitable fallback model instead of returning a refusal.
    betas=["server-side-fallback-2026-07-01"],
    model_kwargs={"fallbacks": "default"},
)

graph = build_orchestrator(model, SubagentRegistry(build_subagents(model)))
