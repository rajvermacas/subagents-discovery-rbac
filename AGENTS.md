# AGENTS.md

Proof of concept: a LangGraph **Deep Agent** on **LangGraph Agent Server** that
discovers, per user and per message, only the subagents that user may use.

## Design (agreed)

- **Auth:** local JWT minter (stand-in for Microsoft Entra ID). Tokens carry
  Entra-style claims (`oid`, `roles`). The server's `@auth.authenticate`
  verifies every request; identity comes only from a verified token.
- **Subagents are user-created and private.** Any user can create one; only its
  creator can see, run, or call it. Never shared across users.
- **A subagent = prompt + model + tools from the tool catalog.** The catalog is a
  fixed, server-side list of named tools. Users pick tool names; they cannot
  upload code, and may only pick tools their own roles allow.
- **Mode is chosen at creation:** `blocking` (deepagents dict `SubAgent`, runs
  in-process, parent waits) or `async` (deepagents `AsyncSubAgent`, background
  run on the Agent Server, parent gets a task id).
- **Storage:** each subagent is an Agent Server **Assistant** of one generic
  `subagent` graph. Config holds the spec; metadata holds `owner` and `mode`.
  The `assistant_id` lets the owner call the subagent directly (others get 403).
- **Discovery:** the orchestrator is a graph *factory* the server calls on every
  run. It reads the user from `ServerRuntime`, loads that user's subagents, and
  calls `create_deep_agent`. New subagents work from the next message, with no
  restart.
- **Build order:** blocking end to end with access tests first, then async.

### Security invariants (test these)

- Another user's subagent is never listed, run, or called directly (403).
- Creating a subagent never grants a tool the creator's roles do not allow.
- Async calls must forward the user's token and override deepagents' default
  `x-auth-scheme: langsmith` header, so they go through our auth handler and
  not the LangSmith/Studio path.
- Threads are owner-scoped. Raw tokens are never persisted in thread state.

## Models

All models come from **OpenCode Go** (key: `OPENCODE_API_KEY` in `.env`,
OpenAI-compatible endpoint `https://opencode.ai/inference/go/openai/v1`).

| Use | Model | Reasoning effort |
|---|---|---|
| Deep agent and all subagents (the app) | `muse-ember-1.1` | high |
| Code review | `deepseek-v4.1-flash` | high |
| Live test driver | `muse-ember-1.1` | high |

## OpenCode CLI

The `opencode` CLI (v2.6+) is installed and logged in to OpenCode Go. Model
format is `provider/model#variant`, where the variant is the reasoning effort.
Run it from the repo root. Use `--archived` so scripted sessions stay out of the
session list.

### Code review: DeepSeek V4.1 Flash, high

Use the read-only `plan` agent so the reviewer cannot edit files:

```sh
opencode run --archived --agent plan \
  -m "opencode-go/deepseek-v4.1-flash#high" \
  "Review the uncommitted changes in this repo (run git diff and git diff --staged). \
Focus on correctness and the security invariants in AGENTS.md. \
Report each finding as file:line, the problem, and a concrete failing scenario. \
Do not edit files."
```

Treat findings as input: verify each one against the code before acting on it.

### Live test: Muse Ember 1.1, high

1. Start the server: `uv run langgraph dev --no-browser`.
2. Let Ember drive the running app as a tester and report what happened:

```sh
opencode run --archived --auto \
  -m "opencode-go/muse-ember-1.1#high" \
  "The LangGraph Agent Server for this repo is running at http://127.0.0.1:2024. \
Mint tokens for two users, then as user A create a blocking subagent, \
use it through the deep agent, and call it directly by assistant_id. \
As user B, confirm A's subagent is not listed and a direct call returns 403. \
Report each step with the HTTP status and the agent's reply."
```

`--auto` lets Ember run shell commands without prompts. Use it only against
the local dev server.

## Conventions

- Never commit `.env` or tokens.
- Commit to `main`; remote is `origin`
  (github.com/rajvermacas/subagents-discovery-rbac).
