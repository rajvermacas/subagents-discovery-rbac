# subagent-discover-rbac

Proof of concept for a LangGraph Deep Agent on LangGraph Agent Server that discovers each user's available subagents on every run. Each subagent is stored as an Agent Server assistant of the `subagent` graph, either private to its owner or shared with roles the owner holds, with tools chosen from a fixed server-side catalog. At creation, each subagent chooses `blocking` mode (runs in-process via deepagents `SubAgent`; the parent waits) or `async` mode (runs as a background task on the Agent Server via deepagents `AsyncSubAgent`).

## Architecture

```mermaid
flowchart LR
  UI["Browser (ui/)<br/>Bearer JWT"] -->|"HTTP via /api proxy"| Guard["GuardMiddleware<br/>(routes.py)"]
  Guard --> Auth["@auth.authenticate & @auth.on<br/>(auth.py)"]
  Auth --> Orch["make_orchestrator factory<br/>(graphs.py)"]
  Auth --> Sub["make_subagent factory<br/>(graphs.py)"]
  Orch -->|"client_as() + visible_to()"| Asst["Assistants (graph: subagent)<br/>context: spec, metadata: owner/roles/mode"]
  Orch -.->|"async: x-auth-scheme: bearer"| Sub
  Sub -->|"assistants.get(assistant_id)"| Asst
```

`langgraph.json` registers two graph factories (`orchestrator` and `subagent`), the auth handler (`auth.py:auth`, with `disable_studio_auth: true`), and custom HTTP routes (`routes.py:app`). `make_orchestrator` disables deepagents' built-in general-purpose subagent, reads the caller from `ServerRuntime`, searches visible `subagent` assistants on every run, and builds the deep agent fresh—so new or deleted subagents apply on the next message without a restart.

Where the access rules are enforced:

- **Standard Agent Server routes:** `@auth.authenticate` and `@auth.on` in `src/rbac_agents/auth.py` (default deny: unhandled `resource.action` returns `403`).
- **Global HTTP guard:** `GuardMiddleware` in `src/rbac_agents/routes.py` blocks `/internal/*` (`404`) and rejects `POST /assistants` requests containing `assistant_id` or `if_exists` (`400`), bodies over 1 MiB (`413`), or invalid JSON (`400`).
- **Custom routes:** `routes.py` bypasses `@auth.authenticate`, so `GET /catalog` verifies the Bearer token directly.
- **Server-side lookups:** `src/rbac_agents/server_client.py` calls the in-process Agent Server client with a short-lived Bearer token and `x-auth-scheme: bearer` (overriding deepagents' default `x-auth-scheme: langsmith`), so orchestrator discovery and async subagent runs hit the same auth handlers.
- **Run-time re-check:** `make_orchestrator` and `make_subagent` in `src/rbac_agents/graphs.py` load the stored assistant spec (ignoring run-level `context` and `config`) and re-run `catalog.tools_for` against the caller's current token roles.

## Access rules

- **Authentication:** `Authorization: Bearer <jwt>` is required; `x-auth-scheme: langsmith` is disabled (`disable_studio_auth: true`). Identity and roles (`oid`, `name`, `roles`) come only from the verified token.
- **Visibility:** a user can read, list, and run assistants matching `owner == me OR created_by == "system" OR roles contains r` for each role `r` in their token (`auth.visible_to`). The `created_by: "system"` clause covers server-defined assistants such as `orchestrator` and the default `subagent` assistant (which the UI and orchestrator skip because it has no `metadata.owner`).
- **Creating a subagent (`POST /assistants`, `graph_id: "subagent"`):**
  - Only `graph_id: "subagent"` can be created (`403` otherwise).
  - `metadata.owner` is forced to the caller; client-supplied `owner` and extra metadata keys are discarded.
  - `name` must match `^[a-z][a-z0-9-]{1,40}$` and not collide with a subagent the caller can already see (`400`).
  - `context` requires `description`, `system_prompt`, `model` (default and only allowed value: `muse-ember-1.1`), and `tools` (names from `src/rbac_agents/catalog.py`; users cannot upload code).
  - `metadata.mode` must be `blocking` or `async`.
- **Sharing and tool-role rules (`catalog.validate_subagent`):**
  - A creator may share (`metadata.roles`) only with roles they hold; an empty list makes the subagent private.
  - Catalog tools: `calculator` and `current_time` (no role), `hr_policy_lookup` (requires `hr`), `finance_ledger_query` (requires `finance`).
  - A role-restricted tool requires the creator to hold that role and allows `metadata.roles` to contain only that same role (or be empty), so sharing cannot expose a tool to someone without the required role.
  - Roles are re-checked at run time (`catalog.tools_for`): if a user loses a role, the orchestrator skips that subagent and direct runs fail.
- **Delete and update:** only the owner can delete a subagent (`{"owner": ctx.user.identity}`; non-owners get `404`). Updates are denied for everyone (`403`; delete and recreate instead).
- **Threads and runs:** threads are owner-scoped for read, search, update, delete, and runs. `owner` is stamped on `threads.create`, `threads.create_run` (covering implicit `if_not_exists: "create"` threads), and `threads.update`.

## Quick start

Requires Python 3.11+, `uv`, and Node.js. Models are served by OpenCode Go (`https://opencode.ai/inference/go/openai/v1`, `use_responses_api=True`, `reasoning_effort="high"` in `src/rbac_agents/llm.py`).

1. Copy `.env.example` to `.env` and set `OPENCODE_API_KEY`:
   ```sh
   cp .env.example .env
   ```
2. Install Python dependencies and start the Agent Server on `http://127.0.0.1:2024`:
   ```sh
   uv sync
   uv run langgraph dev --no-browser --port 2024
   ```
3. In another terminal, install UI dependencies and start the dev server (proxies `/api` to `http://127.0.0.1:2024`):
   ```sh
   cd ui
   npm install
   npm run dev
   ```
4. Open `http://localhost:5173` and select a dev user (`src/rbac_agents/identity.py`):

| id | name | roles |
|---|---|---|
| `alice` | Alice | `hr` |
| `bob` | Bob | `hr` |
| `xavier` | Xavier | `finance` |

The backend ↔ UI interface is documented in `docs/api-contract.md`.

## Tests

The Agent Server must be running on `http://127.0.0.1:2024`.

- **Backend tests (`pytest`):**
  ```sh
  uv run pytest -q tests
  ```
  - `tests/test_access.py`: authentication, visibility, creation/sharing/tool-role rules, delete/update ownership, thread scoping, `/catalog`, `/dev/login`, and `GuardMiddleware` regressions. Note: `test_run_context_cannot_override_spec` runs against the live model.
  - `tests/test_async_access.py` (`@pytest.mark.llm`): launches a private async subagent through `orchestrator` and checks that `xavier` and `bob` cannot read, stream, or cancel its task thread. Requires a live `OPENCODE_API_KEY`.
  - `tests/test_unique_names.py`: unit test for `_unique_names` handle deduplication.
  - Skip the `llm`-marked async test module with: `uv run pytest -q tests -m "not llm"`.
- **UI end-to-end tests (Playwright; chat smoke test uses the live LLM):**
  ```sh
  cd ui
  npx playwright install chromium
  npm run e2e
  ```
  Playwright starts or reuses the Vite dev server on port 5173.

## Known limits

- Name uniqueness is checked in the create auth handler (`auth._name_taken`), before the server stores the record, so simultaneous creates can produce duplicate visible names (found by a concurrency test). The deep agent gives each duplicate a distinct handle (`graphs._unique_names`), so nothing breaks.
- Async subagent runs authenticate with a short-lived service token minted from the caller's roles (`server_client.SERVICE_TOKEN_TTL`, 15 min). A role removed mid-task takes effect when that token expires, as with user tokens.
- **Dev-only identity provider:** `src/rbac_agents/identity.py` mints and verifies RS256 JWTs using a local key stored in `.dev-keys/signing-key.pem` (generated on first use, never committed) with issuer `rbac-agents-dev-idp` and audience `rbac-agents`. `GET /dev/users` and `POST /dev/login` in `routes.py` are unauthenticated and exist for local development only.
- **Moving to Microsoft Entra ID:**
  - Replace `identity.verify` with JWKS validation (`jwt.PyJWKClient`) against Entra's keys, issuer, and audience; token claims (`oid`, `name`, `roles`) already match.
  - Replace local token minting in `server_client.auth_headers` with an On-Behalf-Of (OBO) token exchange.
  - Remove `/dev/users` and `/dev/login` from `src/rbac_agents/routes.py`, and replace the UI's dev user picker with an Entra sign-in flow.
