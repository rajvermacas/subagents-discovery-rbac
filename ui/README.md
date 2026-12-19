# Subagent RBAC UI

React + Vite + TypeScript UI for the LangGraph Agent Server deep-agent RBAC demo.

## Run

The backend must be running on **http://127.0.0.1:2024** (the Vite dev server proxies
`/api` to it, stripping the `/api` prefix):

```sh
# from the repository root
uv run langgraph dev --no-browser --port 2024
```

Then start the UI:

```sh
cd ui
npm install
npm run dev
```

Open http://localhost:5173, pick a dev user, and use the Chat and Subagents tabs.

## Build

```sh
cd ui
npm run build
```

## Notes

- All backend calls live in `src/api.ts`. The LangGraph SDK client uses
  `apiUrl = ${window.location.origin}/api` with the user's Bearer token in
  `defaultHeaders`.
- The access token and current user are stored in `sessionStorage` for the tab.
- Chat threads store their target (`"orchestrator"` or a subagent's `assistant_id`)
  in thread metadata at creation and reuse it when reopened.
