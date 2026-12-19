"""Ask the orchestrator a question as one of the demo users, via the Agent Server API.

    uv run python scripts/chat.py alice "How many days of annual leave do I get?"
    uv run python scripts/chat.py dave  "What's the marketing budget?"   # denied
"""

import asyncio
import sys

from langgraph_sdk import get_client

from rbac_agents.dev_tokens import DEMO_USERS, demo_token


async def main(user: str, question: str) -> None:
    client = get_client(
        url="http://127.0.0.1:2024",
        headers={"Authorization": f"Bearer {demo_token(user)}"},
    )
    thread = await client.threads.create()
    result = await client.runs.wait(
        thread["thread_id"], "orchestrator",
        input={"messages": [{"role": "user", "content": question}]},
    )
    for message in result["messages"]:
        if message["type"] == "tool":
            print(f"  [{message['name']}] {message['content']}")
    print(f"{user} ({', '.join(DEMO_USERS[user])}): {result['messages'][-1]['content']}")


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in DEMO_USERS:
        sys.exit(f"usage: chat.py {{{'|'.join(DEMO_USERS)}}} \"question\"")
    asyncio.run(main(sys.argv[1], sys.argv[2]))
