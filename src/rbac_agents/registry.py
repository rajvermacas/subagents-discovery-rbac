"""Subagent policy registry: the single owner of "which role may use which subagent".

Both discovery (what the orchestrator's LLM is shown) and enforcement (what is
allowed to execute) go through this class, so they cannot drift apart.
"""

from collections.abc import Iterable
from dataclasses import dataclass

from langchain_core.runnables import Runnable


@dataclass(frozen=True)
class Subagent:
    name: str
    description: str
    required_role: str
    agent: Runnable


class SubagentRegistry:
    def __init__(self, subagents: Iterable[Subagent]):
        self._by_name = {s.name: s for s in subagents}

    def discover(self, roles: Iterable[str]) -> list[Subagent]:
        """Subagents visible to a user holding `roles`."""
        roles = set(roles)
        return [s for s in self._by_name.values() if s.required_role in roles]

    def authorize(self, name: str, roles: Iterable[str]) -> Subagent:
        """Return the subagent if `roles` permit it; raise PermissionError otherwise.

        Unknown and forbidden names get the same error so callers cannot probe
        which subagents exist.
        """
        subagent = self._by_name.get(name)
        if subagent is None or subagent.required_role not in set(roles):
            raise PermissionError(f"Access denied: you are not permitted to use '{name}'.")
        return subagent
