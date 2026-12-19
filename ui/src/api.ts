import { Client, type Assistant, type Thread } from "@langchain/langgraph-sdk";
import {
  compareTimestampsDesc,
  contentToText,
  historyToMessages,
  isDeepAgentsNotificationMessage,
  truncateThreadTitle,
} from "./messages";
import type {
  Catalog,
  CatalogTool,
  CreateSubagentInput,
  Session,
  StreamChunk,
  Subagent,
  SubagentMode,
  ThreadSummary,
  User,
} from "./types";

type Rec = Record<string, unknown>;

function isRec(value: unknown): value is Rec {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function apiBase(): string {
  return `${window.location.origin}/api`;
}

export const UNAUTHORIZED_EVENT = "subagent-rbac:unauthorized";

function notifyUnauthorized(token: string): void {
  if (loadSession()?.token === token) {
    clearSession();
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT, { detail: { token } }));
  }
}

function getClient(token: string): Client {
  return new Client({
    apiUrl: apiBase(),
    defaultHeaders: { Authorization: `Bearer ${token}` },
    callerOptions: {
      fetch: async (...args: Parameters<typeof fetch>) => {
        const response = await fetch(...args);
        if (response.status === 401) notifyUnauthorized(token);
        return response;
      },
    },
  });
}

function tokenFromRequestInit(init?: RequestInit): string | null {
  const headers = init?.headers;
  if (!headers) return null;
  let authorization: string | null = null;
  if (headers instanceof Headers) {
    authorization = headers.get("Authorization");
  } else if (Array.isArray(headers)) {
    const pair = headers.find(([name]) => name.toLowerCase() === "authorization");
    authorization = pair ? pair[1] : null;
  } else {
    for (const [name, value] of Object.entries(headers)) {
      if (name.toLowerCase() === "authorization" && typeof value === "string") {
        authorization = value;
        break;
      }
    }
  }
  if (!authorization) return null;
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() || null : null;
}

/* -------------------------------------------------------------------------- */
/* Session (sessionStorage)                                                   */
/* -------------------------------------------------------------------------- */

const SESSION_KEY = "subagent-rbac-session";

function normalizeUser(raw: unknown): User | null {
  if (!isRec(raw)) return null;
  const id = asString(raw.id);
  if (!id) return null;
  return {
    id,
    name: asString(raw.name, id),
    roles: asStringArray(raw.roles),
  };
}

export function loadSession(): Session | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRec(parsed)) return null;
    const token = asString(parsed.token);
    const user = normalizeUser(parsed.user);
    if (!token || !user) return null;
    return { token, user };
  } catch {
    return null;
  }
}

export function saveSession(session: Session): void {
  try {
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Storage may be unavailable (private mode/quota); the in-memory session still works.
  }
}

export function clearSession(): void {
  try {
    window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore storage failures.
  }
}

/* -------------------------------------------------------------------------- */
/* Error handling                                                             */
/* -------------------------------------------------------------------------- */

function parseDetail(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const candidates = [trimmed];
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start !== -1 && end > start) candidates.push(trimmed.slice(start, end + 1));

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (isRec(parsed) && "detail" in parsed) {
        const detail = parsed.detail;
        if (typeof detail === "string") return detail;
        if (detail != null) {
          try {
            return JSON.stringify(detail);
          } catch {
            return String(detail);
          }
        }
      }
    } catch {
      // Not JSON; try the next candidate.
    }
  }

  const match = trimmed.match(/"detail"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (match) {
    try {
      return JSON.parse(`"${match[1]}"`) as string;
    } catch {
      return match[1];
    }
  }
  return null;
}

/** Extract a human-readable message, preferring the server's `{detail}` field. */
export function errorDetail(error: unknown): string {
  if (error == null) return "Unknown error";
  if (typeof error === "string") return parseDetail(error) ?? error;
  if (error instanceof Error) {
    const extra = error as unknown as Rec;
    for (const key of ["detail", "body", "response"]) {
      const value = extra[key];
      if (typeof value === "string") {
        const detail = parseDetail(value);
        if (detail) return detail;
      } else if (isRec(value) && typeof value.detail === "string") {
        return value.detail;
      }
    }
    return parseDetail(error.message) ?? error.message;
  }
  if (isRec(error)) {
    if (typeof error.detail === "string") return error.detail;
    if (typeof error.message === "string") return parseDetail(error.message) ?? error.message;
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }
  return String(error);
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const token = tokenFromRequestInit(init);
  let response: Response;
  try {
    response = await fetch(`${apiBase()}${path}`, init);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Network request to ${path} failed: ${message}`);
  }
  if (response.status === 401 && token) notifyUnauthorized(token);

  const text = await response.text();
  let parsed: unknown;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (!response.ok) {
    let detail: string | null = null;
    if (isRec(parsed)) {
      if (typeof parsed.detail === "string") detail = parsed.detail;
      else if (parsed.detail != null) {
        try {
          detail = JSON.stringify(parsed.detail);
        } catch {
          detail = String(parsed.detail);
        }
      }
    } else if (typeof parsed === "string" && parsed.trim()) {
      detail = parseDetail(parsed) ?? parsed.trim();
    }
    throw new Error(detail ?? `HTTP ${response.status} ${response.statusText}`.trim());
  }

  return parsed as T;
}

/* -------------------------------------------------------------------------- */
/* Dev auth routes                                                            */
/* -------------------------------------------------------------------------- */

export async function listDevUsers(): Promise<User[]> {
  const data = await requestJson<unknown>("/dev/users");
  if (!Array.isArray(data)) throw new Error("Unexpected response from /dev/users");
  const users: User[] = [];
  for (const item of data) {
    const user = normalizeUser(item);
    if (user) users.push(user);
  }
  return users;
}

export async function devLogin(userId: string): Promise<Session> {
  const data = await requestJson<unknown>("/dev/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user_id: userId }),
  });
  if (!isRec(data) || typeof data.access_token !== "string" || !data.access_token) {
    throw new Error("Unexpected response from /dev/login");
  }
  const user = normalizeUser(data.user);
  if (!user) throw new Error("Unexpected user in /dev/login response");
  return { token: data.access_token, user };
}

export async function getCatalog(token: string): Promise<Catalog> {
  const data = await requestJson<unknown>("/catalog", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!isRec(data)) throw new Error("Unexpected response from /catalog");

  const tools: CatalogTool[] = [];
  if (Array.isArray(data.tools)) {
    for (const raw of data.tools) {
      if (!isRec(raw)) continue;
      const name = asString(raw.name);
      if (!name) continue;
      tools.push({
        name,
        description: asString(raw.description),
        required_role: typeof raw.required_role === "string" && raw.required_role ? raw.required_role : null,
      });
    }
  }

  return {
    tools,
    models: asStringArray(data.models),
  };
}

/* -------------------------------------------------------------------------- */
/* Subagents (assistants of graph "subagent")                                 */
/* -------------------------------------------------------------------------- */

function toSubagent(assistant: Assistant): Subagent {
  const context = isRec(assistant.context) ? assistant.context : {};
  const metadata = isRec(assistant.metadata) ? assistant.metadata : {};
  const mode: SubagentMode = metadata.mode === "async" ? "async" : "blocking";
  return {
    assistantId: assistant.assistant_id,
    name: asString(assistant.name, "(unnamed)"),
    description: asString(context.description),
    systemPrompt: asString(context.system_prompt),
    model: asString(context.model),
    tools: asStringArray(context.tools),
    owner: asString(metadata.owner),
    roles: asStringArray(metadata.roles),
    mode,
  };
}

export async function listSubagents(token: string): Promise<Subagent[]> {
  const client = getClient(token);
  const assistants = await client.assistants.search({ graphId: "subagent", limit: 100 });
  // The Agent Server also returns the graph's own system assistant (id "subagent",
  // metadata.created_by === "system"); it is not a user-facing subagent.
  return assistants
    .filter(
      (assistant) =>
        assistant.assistant_id !== "subagent" &&
        !(isRec(assistant.metadata) && assistant.metadata.created_by === "system"),
    )
    .map(toSubagent);
}

export async function createSubagent(
  token: string,
  input: CreateSubagentInput,
): Promise<Subagent> {
  const client = getClient(token);
  const created = await client.assistants.create({
    graphId: "subagent",
    name: input.name,
    context: {
      description: input.description,
      system_prompt: input.system_prompt,
      model: input.model,
      tools: input.tools,
    },
    metadata: {
      roles: input.roles,
      mode: input.mode,
    },
  });
  return toSubagent(created);
}

export async function deleteSubagent(token: string, assistantId: string): Promise<void> {
  const client = getClient(token);
  await client.assistants.delete(assistantId);
}

/* -------------------------------------------------------------------------- */
/* Threads and runs                                                           */
/* -------------------------------------------------------------------------- */

function firstUserMessageText(values: unknown): string {
  if (!isRec(values) || !Array.isArray(values.messages)) return "";
  for (const raw of values.messages) {
    if (!isRec(raw)) continue;
    const kind = String(raw.type ?? raw.role ?? "").toLowerCase();
    if ((kind === "human" || kind === "user") && !isDeepAgentsNotificationMessage(raw)) {
      const text = contentToText(raw.content).replace(/\s+/g, " ").trim();
      if (text) return text;
    }
  }
  return "";
}

function toThreadSummary(thread: Thread): ThreadSummary {
  const metadata = isRec(thread.metadata) ? thread.metadata : {};
  return {
    id: thread.thread_id,
    target: asString(metadata.target),
    title: truncateThreadTitle(firstUserMessageText(thread.values)) || thread.thread_id.slice(-6),
    createdAt: thread.created_at,
    updatedAt: thread.updated_at,
  };
}

export async function listThreads(token: string): Promise<ThreadSummary[]> {
  const client = getClient(token);
  const pageSize = 50;
  const maxPages = 10;
  const visible = new Map<string, ThreadSummary>();
  for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
    const page = await client.threads.search({
      limit: pageSize,
      offset: pageIndex * pageSize,
      sortBy: "updated_at",
      sortOrder: "desc",
    });
    for (const thread of page) {
      const summary = toThreadSummary(thread);
      // Async subagent tasks create their own threads (no `target`); those
      // are internal to the deep agent, not user conversations.
      if (summary.target !== "") visible.set(summary.id, summary);
    }
    if (page.length < pageSize || visible.size >= pageSize) break;
  }
  return Array.from(visible.values())
    .sort((a, b) => compareTimestampsDesc(a.updatedAt, b.updatedAt))
    .slice(0, pageSize);
}

export async function createThread(
  token: string,
  target: string,
  signal?: AbortSignal,
): Promise<ThreadSummary> {
  const client = getClient(token);
  const thread = await client.threads.create({ metadata: { target }, signal });
  return toThreadSummary(thread);
}

export async function getThreadHistory(token: string, threadId: string) {
  const client = getClient(token);
  const state = await client.threads.getState(threadId);
  return historyToMessages(state.values);
}

export async function* streamReply(
  token: string,
  threadId: string,
  assistantId: string,
  content: string,
  signal?: AbortSignal,
): AsyncGenerator<StreamChunk> {
  const client = getClient(token);
  const stream = client.runs.stream(threadId, assistantId, {
    input: { messages: [{ role: "user", content }] },
    streamMode: ["messages-tuple", "updates"],
    signal,
  });
  for await (const chunk of stream) {
    yield { event: String(chunk.event), data: chunk.data as unknown };
  }
}
