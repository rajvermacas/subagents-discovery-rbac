"""Tool catalog and the rules for what a subagent may contain and who it may be shared with.

Users never upload code: a subagent names tools from `TOOLS`. Each tool may be
restricted to one role. `validate_subagent` is the single owner of the
creation/sharing rules.
"""

import ast
import operator
import re
from dataclasses import dataclass
from datetime import UTC, datetime

from langchain_core.tools import BaseTool, tool

MODELS = ("muse-ember-1.1",)
DEFAULT_MODEL = "muse-ember-1.1"
NAME_PATTERN = re.compile(r"^[a-z][a-z0-9-]{1,40}$")
MODES = ("blocking", "async")

_OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Pow: operator.pow,
    ast.USub: operator.neg,
}


def _eval(node: ast.AST) -> float:
    if isinstance(node, ast.Constant) and isinstance(node.value, int | float):
        return node.value
    if isinstance(node, ast.BinOp) and type(node.op) in _OPS:
        return _OPS[type(node.op)](_eval(node.left), _eval(node.right))
    if isinstance(node, ast.UnaryOp) and type(node.op) in _OPS:
        return _OPS[type(node.op)](_eval(node.operand))
    raise ValueError("only numbers and + - * / ** are allowed")


@tool
def calculator(expression: str) -> str:
    """Evaluate an arithmetic expression, e.g. '(1200 * 12) / 52'."""
    try:
        return str(_eval(ast.parse(expression, mode="eval").body))
    except (SyntaxError, ValueError, ZeroDivisionError, OverflowError) as exc:
        return f"error: {exc}"


@tool
def current_time() -> str:
    """Current UTC date and time in ISO 8601."""
    return datetime.now(UTC).isoformat(timespec="seconds")


_HR_POLICIES = {
    "leave": "Employees get 25 days of paid annual leave; up to 5 unused days carry over to the next year.",
    "remote": "Remote work is allowed up to 3 days per week with manager approval.",
    "parental": "Primary caregivers get 26 weeks of paid parental leave; secondary caregivers get 6 weeks.",
}


@tool
def hr_policy_lookup(topic: str) -> str:
    """Look up an internal HR policy. Topics: leave, remote, parental."""
    return _HR_POLICIES.get(topic.lower().strip(), f"No policy for {topic!r}. Topics: {', '.join(_HR_POLICIES)}.")


_LEDGER = {
    "Q1": {"revenue": 4_200_000, "expenses": 3_100_000},
    "Q2": {"revenue": 4_650_000, "expenses": 3_300_000},
    "Q3": {"revenue": 5_010_000, "expenses": 3_520_000},
}


@tool
def finance_ledger_query(quarter: str) -> str:
    """Revenue and expenses (USD) for a quarter of the current fiscal year: Q1, Q2 or Q3."""
    row = _LEDGER.get(quarter.upper().strip())
    if row is None:
        return f"No ledger data for {quarter!r}. Quarters: {', '.join(_LEDGER)}."
    return f"{quarter.upper()}: revenue {row['revenue']}, expenses {row['expenses']}, profit {row['revenue'] - row['expenses']}"


@dataclass(frozen=True)
class CatalogTool:
    tool: BaseTool
    required_role: str | None


TOOLS = {
    t.tool.name: t
    for t in (
        CatalogTool(calculator, None),
        CatalogTool(current_time, None),
        CatalogTool(hr_policy_lookup, "hr"),
        CatalogTool(finance_ledger_query, "finance"),
    )
}


class SubagentRuleError(ValueError):
    """A subagent definition breaks a creation or sharing rule."""


def validate_subagent(
    user_roles: tuple[str, ...], name: object, context: object, metadata: dict
) -> dict:
    """Check a new subagent against the rules; return its normalized context.

    Rules: valid name, mode and model; tools come from the catalog; the creator
    shares only with roles they hold; a role-restricted tool needs the creator
    to hold that role and may be shared only with that same role.
    """
    if not isinstance(name, str) or not NAME_PATTERN.match(name):
        raise SubagentRuleError(f"name must match {NAME_PATTERN.pattern}")
    if not isinstance(context, dict):
        raise SubagentRuleError("context must be an object")
    description = context.get("description")
    system_prompt = context.get("system_prompt")
    model = context.get("model", DEFAULT_MODEL)
    tools = context.get("tools", [])
    for field, value in (("description", description), ("system_prompt", system_prompt)):
        if not isinstance(value, str) or not value.strip():
            raise SubagentRuleError(f"context.{field} is required")
    if model not in MODELS:
        raise SubagentRuleError(f"model must be one of {', '.join(MODELS)}")
    if not isinstance(tools, list) or not all(isinstance(t, str) for t in tools):
        raise SubagentRuleError("context.tools must be a list of tool names")

    roles = metadata.get("roles", [])
    mode = metadata.get("mode")
    if not isinstance(roles, list) or not all(isinstance(r, str) for r in roles):
        raise SubagentRuleError("metadata.roles must be a list of role names")
    if mode not in MODES:
        raise SubagentRuleError(f"metadata.mode must be one of {', '.join(MODES)}")
    if foreign := sorted(set(roles) - set(user_roles)):
        raise SubagentRuleError(f"you can only share with roles you hold; not: {', '.join(foreign)}")

    for name_ in tools:
        entry = TOOLS.get(name_)
        if entry is None:
            raise SubagentRuleError(f"unknown tool {name_!r}")
        required = entry.required_role
        if required is None:
            continue
        if required not in user_roles:
            raise SubagentRuleError(f"tool {name_!r} requires role {required!r}")
        if any(r != required for r in roles):
            raise SubagentRuleError(f"tool {name_!r} is restricted to role {required!r}; share only with that role")

    return {
        "description": description.strip(),
        "system_prompt": system_prompt.strip(),
        "model": model,
        "tools": list(dict.fromkeys(tools)),
    }


def tools_for(tool_names: list[str], user_roles: tuple[str, ...] | list[str]) -> list[BaseTool]:
    """Resolve a stored spec's tools for the current caller. Roles are checked
    again at run time because the caller's token roles can change after creation.
    Raises `SubagentRuleError` if any tool is unknown or not allowed."""
    tools = []
    for name in tool_names:
        entry = TOOLS.get(name)
        if entry is None:
            raise SubagentRuleError(f"unknown tool {name!r}")
        if entry.required_role is not None and entry.required_role not in user_roles:
            raise SubagentRuleError(f"tool {name!r} requires role {entry.required_role!r}")
        tools.append(entry.tool)
    return tools
