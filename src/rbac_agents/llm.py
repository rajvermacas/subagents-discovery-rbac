"""Chat models served by OpenCode Go (OpenAI-compatible API)."""

import os

from langchain_openai import ChatOpenAI

BASE_URL = "https://opencode.ai/inference/go/openai/v1"
USER_AGENT = "rbac-agents/0.1"


def chat_model(model: str, session_id: str) -> ChatOpenAI:
    """OpenCode Go asks for a stable `x-opencode-session` per conversation
    (routing and prompt caching) and an app-specific User-Agent."""
    return ChatOpenAI(
        model=model,
        base_url=BASE_URL,
        api_key=os.environ["OPENCODE_API_KEY"],
        reasoning_effort="high",
        use_responses_api=True,
        timeout=300,
        default_headers={"x-opencode-session": session_id, "User-Agent": USER_AGENT},
    )
