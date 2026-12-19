"""Agent Server client that acts as a given user.

Server-side code (the orchestrator, create-time checks) calls the Agent Server
API with a short-lived token minted for the requesting user, so every lookup
goes through the same auth handlers as the user's own requests: there is one
enforcement point. With Entra this becomes an On-Behalf-Of token exchange.
"""

from langgraph_sdk import get_client
from langgraph_sdk.client import LangGraphClient

from rbac_agents.identity import mint

SERVICE_TOKEN_TTL = 15 * 60


def auth_headers(user_id: str, name: str, roles: list[str] | tuple[str, ...]) -> dict[str, str]:
    # Any x-auth-scheme other than "langsmith" keeps requests on our auth handler.
    return {
        "Authorization": f"Bearer {mint(user_id, name, roles, ttl=SERVICE_TOKEN_TTL)}",
        "x-auth-scheme": "bearer",
    }


def client_as(user_id: str, name: str, roles: list[str] | tuple[str, ...]) -> LangGraphClient:
    """In-process (ASGI) client authenticated as the user."""
    return get_client(headers=auth_headers(user_id, name, roles))
