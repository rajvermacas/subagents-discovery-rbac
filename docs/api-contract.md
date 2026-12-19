# API contract (backend ↔ UI)

The backend is a LangGraph Agent Server (`uv run langgraph dev`, port 2024).
The UI talks to it only through what is listed here. Anything not listed is
not available.

## Dev users

Fixed directory, local JWT minter (stand-in for Microsoft Entra ID):

| id | name | roles |
|---|---|---|
| `alice` | Alice | `hr` |
| `bob` | Bob | `hr` |
| `xavier` | Xavier | `finance` |

## Custom routes

| Method | Path | Auth | Body | Response |
|---|---|---|---|---|
| GET | `/dev/users` | none | — | `[{id, name, roles: string[]}]` |
| POST | `/dev/login` | none | `{user_id}` | `{access_token, user: {id, name, roles}}` |
| GET | `/catalog` | Bearer | — | `{tools: [{name, description, required_role: string \| null}], models: string[]}` |

`/dev/*` exists for local development only.

## Agent Server API (standard, every request sends `Authorization: Bearer <access_token>`)

Use `@langchain/langgraph-sdk` (`Client`). The server applies all access rules;
the UI never filters for security, only for convenience.

### Subagents = assistants of graph `subagent`

- **List visible:** `client.assistants.search({ graphId: "subagent", limit: 100 })`.
  The result also contains the server's default `subagent` assistant
  (`metadata.created_by === "system"`, no `owner`); skip it, it is not a subagent.
  Returns only subagents the user owns or that are shared with one of their roles.
- **Create:**
  ```ts
  client.assistants.create({
    graphId: "subagent",
    name,                      // ^[a-z][a-z0-9-]{1,40}$, unique among what the user can see
    context: { description, system_prompt, model, tools },  // tools: catalog names
    metadata: { roles, mode }, // roles: subset of the user's roles (may be empty = private)
                               // mode: "blocking" | "async"
  })
  ```
  The server sets `metadata.owner` to the caller; any client value is ignored.
- **Delete:** `client.assistants.delete(assistantId)`. Owner only.
- Fields to display from an assistant: `assistant_id`, `name`,
  `context.description`, `context.model`, `context.tools`, `metadata.owner`,
  `metadata.roles`, `metadata.mode`.

### Chat

- **Threads:** `client.threads.create({ metadata: { target } })`, where `target`
  is `"orchestrator"` or a subagent's `assistant_id`; `client.threads.search(...)`.
  Threads without `metadata.target` are internal (async subagent tasks create
  them); clients hide them, so page through search results before applying a
  display limit.
  (returns only the caller's threads), `client.threads.getState(threadId)` for history.
- **Talk to the deep agent:** assistant id `"orchestrator"`.
- **Talk to a subagent directly:** its `assistant_id`.
- **Stream a reply:**
  ```ts
  client.runs.stream(threadId, assistantId, {
    input: { messages: [{ role: "user", content }] },
    streamMode: ["messages-tuple", "updates"],
  })
  ```
  Do not send `config` or `context` on runs; they never change a subagent.
- A thread is used with one target (deep agent or one subagent) for its lifetime.
- Message `content` may be a string or an array of content blocks (the model
  uses the Responses API). Render blocks with `type: "text"` (field `text`);
  ignore `type: "reasoning"` blocks.

### Errors

Non-2xx responses carry `{"detail": "<message>"}`. Rule violations (sharing to
a role you do not hold, a tool your roles do not allow, a duplicate name) return
400 or 403. Access to something you cannot see returns 403 or 404.
