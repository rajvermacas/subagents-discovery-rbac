# AGENTS.md

Proof of concept: a LangGraph **Deep Agent** on **LangGraph Agent Server** that
discovers, per user and per message, only the subagents that user may use.

## Design (agreed)

- **Auth:** local JWT minter (stand-in for Microsoft Entra ID). Tokens carry
  Entra-style claims (`oid`, `roles`). The server's `@auth.authenticate`
  verifies every request; identity comes only from a verified token.
- **Access = owner + shared roles.** Any user can create a subagent and always
  keeps access to it. At creation they may share it with roles; everyone holding
  one of those roles can use it. There is no separate "built-in" kind: role
  subagents (HR, Finance, ...) are seeded the same way by a setup script.
  Visibility filter: `{"$or": [{"owner": me}, {"roles": {"$contains": r}}, ...]}`
  (`$or` needs 2+ entries; a user with no roles gets the plain owner filter).
- **A subagent = prompt + model + tools from the tool catalog.** The catalog is a
  fixed, server-side list of named tools, each optionally restricted to a role.
  Users pick tool names; they cannot upload code.
- **Sharing rules:** a creator may share only with roles they hold. A
  role-restricted tool requires the creator to hold that role and may be shared
  only with that same role, so sharing never hands a tool to someone whose roles
  do not allow it. Only the owner can update, re-share, or delete.
- **Mode is chosen at creation:** `blocking` (deepagents dict `SubAgent`, runs
  in-process, parent waits) or `async` (deepagents `AsyncSubAgent`, background
  run on the Agent Server, parent gets a task id).
- **Storage:** each subagent is an Agent Server **Assistant** of one generic
  `subagent` graph. Config holds the spec; metadata holds `owner`, `roles`, and
  `mode`. The `assistant_id` lets anyone with access call the subagent directly;
  everyone else gets 403.
- **Discovery:** the orchestrator is a graph *factory* the server calls on every
  run. It reads the user from `ServerRuntime`, loads that user's subagents, and
  calls `create_deep_agent`. New subagents work from the next message, with no
  restart.
- **Build order:** blocking end to end with access tests first, then async.

### Security invariants (test these)

- A subagent you neither own nor share a role with is never listed, run, or
  called directly (403).
- Creating or sharing a subagent never gives anyone a tool their roles do not
  allow, and never shares to a role the creator does not hold.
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
| React UI builder (`ui/` only) | `deepseek-v4.1-flash` | high |

Also available: the `agy` CLI with Gemini Helium (fast and strong), e.g.
`agy -p "<prompt>" --model gemini-helium-high`. Use it for reviews and quick work.

Never call the dev server's `/internal/*` routes (they are blocked, and one
truncates the database), and never start, stop or restart the server from a
worker; only the orchestrator does that.

DeepSeek V4.1 Flash is slow; Muse Ember 1.1 is fast. Use Ember for anything
that needs a quick turnaround (live tests, smoke checks, short probes); keep
DeepSeek for reviews and larger builds.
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
Do not edit files. \
Time limit: finish the review and report within 15 minutes. If time runs short, \
stop exploring and report what you have verified so far, most severe first."
```

Every DeepSeek review prompt, whether spawned or delegated, must include the
15-minute time limit sentence above.

Treat findings as input: verify each one against the code before acting on it.

### Live test: Muse Ember 1.1, high

1. Start the server: `uv run langgraph dev --no-browser`.
2. Let Ember drive the running app as a tester and report what happened:

```sh
opencode run --archived --auto \
  -m "opencode-go/muse-ember-1.1#high" \
  "The LangGraph Agent Server for this repo is running at http://127.0.0.1:2024. \
Mint tokens for user A (role hr), user B (role hr) and user X (role finance). \
As A, create a private blocking subagent and one shared with role hr; \
use both through the deep agent and call them directly by assistant_id. \
As B, confirm only the hr-shared one is visible and usable. \
As X, confirm neither is listed and direct calls return 403. \
Report each step with the HTTP status and the agent's reply."
```

`--auto` lets Ember run shell commands without prompts. Use it only against
the local dev server.

## Layout

- `docs/api-contract.md`: the only interface between backend and UI. Change it
  first, then both sides.
- `ui/`: React + Vite + TypeScript chat and subagent manager. Dev server proxies
  `/api` to the Agent Server at `http://127.0.0.1:2024`.

## Running

- Server: `uv run langgraph dev --no-browser --port 2024` (needs `OPENCODE_API_KEY` in `.env`).
- Access tests (server must be running, no LLM calls): `uv run pytest -q tests`.
- UI: `cd ui && npm install && npm run dev` (http://localhost:5173).

## Gotchas found while building

- OpenCode Go needs an `x-opencode-session` header per conversation (`llm.py`).
- Muse Ember must be called through the Responses API (`use_responses_api=True`);
  chat completions rejects the named messages agents produce.
- Auth handlers must mutate `value["metadata"]` / `value["context"]` in place;
  reassigning the key is silently ignored.
- `langgraph dev` lets `x-auth-scheme: langsmith` bypass custom auth unless
  `auth.disable_studio_auth` is true (set in `langgraph.json`; tested).

## Known limits

- Name uniqueness is checked in the create auth handler, before the server
  stores the record, so simultaneous creates can produce duplicate visible
  names (found by a concurrency test). The deep agent gives each duplicate a
  distinct handle (`graphs._unique_names`), so nothing breaks.

- Async subagent runs authenticate with a short-lived service token minted
  from the caller's roles (`server_client.SERVICE_TOKEN_TTL`, 15 min). A role
  removed mid-task takes effect when that token expires, as with user tokens.

## Conventions

- Never commit `.env` or tokens.
- Commit to `main`; remote is `origin`
  (github.com/rajvermacas/subagents-discovery-rbac).
