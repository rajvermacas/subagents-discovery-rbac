"""Layer 3 — the specialist subagents.

Each is a small LangChain `create_agent` graph with one mock tool. Swap the mock
data for real APIs when you're ready; the RBAC wiring doesn't change.
"""

from langchain.agents import create_agent
from langchain_core.language_models import BaseChatModel
from langchain_core.tools import tool

from .registry import Subagent


@tool
def lookup_hr_policy(topic: str) -> str:
    """Look up an HR policy by topic (e.g. 'leave', 'parental', 'remote')."""
    policies = {
        "leave": "24 days paid annual leave; up to 5 unused days carry over.",
        "parental": "16 weeks fully paid parental leave for all parents.",
        "remote": "Up to 3 remote days per week with manager approval.",
    }
    return policies.get(topic.lower(), f"No HR policy found for '{topic}'.")


@tool
def get_department_budget(department: str) -> str:
    """Get the current-quarter budget and spend for a department."""
    budgets = {
        "engineering": "Budget $1.2M, spent $870K (72%).",
        "marketing": "Budget $400K, spent $390K (98%).",
        "sales": "Budget $650K, spent $310K (48%).",
    }
    return budgets.get(department.lower(), f"No budget found for '{department}'.")


@tool
def get_service_status(service: str) -> str:
    """Get the deployment and health status of a service."""
    services = {
        "api": "Healthy. v4.2.1 deployed 2 hours ago. p99 latency 180ms.",
        "web": "Degraded. Elevated 5xx rate (2.1%) since 09:40 UTC.",
        "worker": "Healthy. Queue depth 12.",
    }
    return services.get(service.lower(), f"Unknown service '{service}'.")


@tool
def search_company_faq(question: str) -> str:
    """Search the general company FAQ."""
    return (
        "Office hours are 9:00-17:30. IT help desk: ext. 4357. "
        "Expense claims are submitted via the Expenses portal by the 5th of each month. "
        "Wi-Fi network: CorpNet; guest network: CorpGuest."
    )


def build_subagents(model: BaseChatModel) -> list[Subagent]:
    def agent(name: str, tool_, prompt: str):
        return create_agent(model, [tool_], system_prompt=prompt, name=name)

    return [
        Subagent(
            name="hr_agent",
            description="Answers questions about HR policies: leave, parental leave, remote work.",
            required_role="hr",
            agent=agent("hr_agent", lookup_hr_policy,
                        "You are the HR specialist. Use your tool to answer concisely."),
        ),
        Subagent(
            name="finance_agent",
            description="Answers questions about department budgets and spend.",
            required_role="finance",
            agent=agent("finance_agent", get_department_budget,
                        "You are the finance specialist. Use your tool to answer concisely."),
        ),
        Subagent(
            name="devops_agent",
            description="Answers questions about service health and deployments.",
            required_role="devops",
            agent=agent("devops_agent", get_service_status,
                        "You are the DevOps specialist. Use your tool to answer concisely."),
        ),
        Subagent(
            name="faq_agent",
            description="Answers general company questions: office hours, IT help, expenses, Wi-Fi.",
            required_role="employee",
            agent=agent("faq_agent", search_company_faq,
                        "You are the company FAQ assistant. Use your tool to answer concisely."),
        ),
    ]
