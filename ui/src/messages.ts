import type { StreamChunk, ToolCallView, UIMessage } from "./types";

type Rec = Record<string, unknown>;

function isRec(value: unknown): value is Rec {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

let idCounter = 0;

/** Generate a UI-local unique id (never sent to the server). */
export function nextId(prefix = "id"): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

export function contentToText(content: unknown): string {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (isRec(part) && part.type === "text" && typeof part.text === "string") {
          return part.text;
        }
        return "";
      })
      .join("");
  }
  if (isRec(content)) {
    if (content.type === "text" && typeof content.text === "string") return content.text;
    return "";
  }
  return String(content);
}

/** Build a compact sidebar title from the first user message. */
export function truncateThreadTitle(text: string, maxLength = 40): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength).trimEnd()}…`;
}

/** Parse an ISO timestamp for ordering/merges; invalid values sort last. */
export function timestampMs(value: string): number {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}

export function compareTimestampsDesc(a: string, b: string): number {
  const aMs = timestampMs(a);
  const bMs = timestampMs(b);
  if (aMs === bMs) return 0;
  return bMs > aMs ? 1 : -1;
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

/** Extract readable error text from string or structured error payloads. */
function errorToText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value == null || value === false) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (isRec(value)) {
    if (Object.keys(value).length === 0) return "";
    const keys = ["detail", "message", "text", "error", "msg"];
    for (const key of keys) {
      const inner = value[key];
      if (typeof inner === "string" && inner.trim()) return inner.trim();
    }
    for (const key of keys) {
      const inner = value[key];
      if (inner != null) {
        const text = errorToText(inner);
        if (text) return text;
      }
    }
    return safeStringify(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "";
    const text = contentToText(value).trim();
    return text || safeStringify(value);
  }
  return String(value);
}

function contentToDisplay(content: unknown): string {
  if (typeof content === "string") return content;
  if (content == null) return "";
  if (isRec(content)) {
    if (content.type === "reasoning") return "";
    return safeStringify(content);
  }
  if (Array.isArray(content)) {
    const text = contentToText(content);
    if (text) return text;
    const visible = content.filter((part) => !(isRec(part) && part.type === "reasoning"));
    if (visible.length === 0) return "";
    return safeStringify(visible);
  }
  return String(content);
}

/** Pretty-print a value (tool arguments, etc.) for display in <pre>. */
export function formatValue(value: unknown): string {
  if (value === undefined) return "(none)";
  if (value === null) return "null";
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        return JSON.stringify(JSON.parse(trimmed), null, 2);
      } catch {
        // Not JSON; show as-is.
      }
    }
    return value;
  }
  return safeStringify(value);
}

type MsgKind = "human" | "ai" | "tool" | "system" | "other";

function kindOf(message: Rec): MsgKind {
  const raw = String(message.type ?? message.role ?? "").toLowerCase();
  if (raw === "human" || raw === "user") return "human";
  if (raw === "ai" || raw === "assistant" || raw.startsWith("ai")) return "ai";
  if (raw === "tool" || raw.startsWith("tool")) return "tool";
  if (raw === "system" || raw.startsWith("system")) return "system";
  return "other";
}

function deepAgentsNotification(message: Rec): Rec | null {
  const additional = isRec(message.additional_kwargs) ? message.additional_kwargs : null;
  if (!additional) return null;
  const notification = additional.deepagents_notification;
  return isRec(notification) ? notification : null;
}

export function isDeepAgentsNotificationMessage(message: unknown): boolean {
  return isRec(message) && deepAgentsNotification(message) !== null;
}

interface RawToolCall {
  id: string;
  name: string;
  args: unknown;
}

function extractToolCalls(message: Rec, fallbackId: string): RawToolCall[] {
  const calls: RawToolCall[] = [];

  const push = (name: unknown, args: unknown, id: unknown, index: number) => {
    if (typeof name !== "string" || !name) return;
    const callId = typeof id === "string" && id ? id : `${fallbackId}-call-${index}`;
    const existing = calls.find((c) => c.id === callId);
    if (existing) {
      existing.name = name;
      if (args !== undefined) existing.args = args;
      return;
    }
    calls.push({ id: callId, name, args });
  };

  if (Array.isArray(message.tool_calls)) {
    message.tool_calls.forEach((call, index) => {
      if (!isRec(call)) return;
      push(call.name, call.args ?? call.arguments ?? {}, call.id, index);
    });
  }

  if (Array.isArray(message.content)) {
    let index = 0;
    for (const part of message.content) {
      if (isRec(part) && (part.type === "tool_use" || part.type === "tool_call")) {
        push(part.name, part.input ?? part.args ?? {}, part.id, index);
        index += 1;
      }
    }
  }

  if (isRec(message.additional_kwargs) && Array.isArray(message.additional_kwargs.tool_calls)) {
    message.additional_kwargs.tool_calls.forEach((call, index) => {
      if (!isRec(call) || !isRec(call.function)) return;
      let args: unknown = call.function.arguments;
      if (typeof args === "string" && (args.startsWith("{") || args.startsWith("["))) {
        try {
          args = JSON.parse(args);
        } catch {
          // Leave as string.
        }
      }
      push(call.function.name, args, call.id, index);
    });
  }

  return calls;
}

function ensureToolCall(toolCalls: ToolCallView[], raw: RawToolCall): ToolCallView {
  let existing = toolCalls.find((tc) => tc.id === raw.id);
  if (!existing) {
    existing = { id: raw.id, name: raw.name, args: raw.args, status: "running" };
    toolCalls.push(existing);
  } else {
    existing.name = raw.name;
    if (raw.args !== undefined) existing.args = raw.args;
  }
  return existing;
}

function applyToolMessage(toolCalls: ToolCallView[], message: Rec): void {
  const toolCallId = typeof message.tool_call_id === "string" ? message.tool_call_id : "";
  const name = typeof message.name === "string" ? message.name : "";
  const status = message.status === "error" ? "error" : "done";
  const result = contentToDisplay(message.content);

  let match = toolCallId ? toolCalls.find((tc) => tc.id === toolCallId) : undefined;
  if (!match && name) {
    match = [...toolCalls].reverse().find((tc) => tc.name === name && tc.result === undefined);
  }
  if (!match) {
    match = { id: toolCallId || nextId("tc"), name: name || "tool", args: undefined, status };
    toolCalls.push(match);
  }
  match.result = result;
  match.status = status;
}

export interface StreamAccumulator {
  content: string;
  toolCalls: ToolCallView[];
  error: string | null;
  tokensReceived: boolean;
  tokenMessageIds: Set<string>;
  lastAiMessageId: string;
  seenFallbackIds: Set<string>;
}

export function createAccumulator(): StreamAccumulator {
  return {
    content: "",
    toolCalls: [],
    error: null,
    tokensReceived: false,
    tokenMessageIds: new Set<string>(),
    lastAiMessageId: "",
    seenFallbackIds: new Set<string>(),
  };
}

function appendAiText(acc: StreamAccumulator, messageId: string, text: string, fromTokens: boolean): void {
  if (!text) return;
  if (fromTokens) {
    if (acc.lastAiMessageId && messageId && acc.lastAiMessageId !== messageId && acc.content) {
      acc.content += "\n\n";
    }
    if (messageId) {
      acc.lastAiMessageId = messageId;
      acc.tokenMessageIds.add(messageId);
    }
    acc.content += text;
    acc.tokensReceived = true;
  } else {
    const key = messageId || `text-${acc.seenFallbackIds.size}-${text.length}`;
    if (acc.seenFallbackIds.has(key)) return;
    acc.seenFallbackIds.add(key);
    if (acc.lastAiMessageId && messageId && acc.lastAiMessageId !== messageId && acc.content) {
      acc.content += "\n\n";
    }
    if (messageId) acc.lastAiMessageId = messageId;
    acc.content += text;
  }
}

function applyFullMessage(acc: StreamAccumulator, message: Rec): void {
  const kind = kindOf(message);
  if (kind === "ai") {
    const messageId = typeof message.id === "string" ? message.id : "";
    const text = contentToText(message.content);
    const tokensForMessage = messageId
      ? acc.tokenMessageIds.has(messageId)
      : acc.tokensReceived;
    if (!tokensForMessage && text) {
      appendAiText(acc, messageId, text, false);
    }
    for (const call of extractToolCalls(message, messageId || nextId("ai"))) {
      ensureToolCall(acc.toolCalls, call);
    }
  } else if (kind === "tool") {
    applyToolMessage(acc.toolCalls, message);
  }
}

function applyMessageTuple(acc: StreamAccumulator, data: unknown): void {
  let message: Rec | undefined;
  if (Array.isArray(data)) {
    if (isRec(data[0])) message = data[0];
  } else if (isRec(data)) {
    message = data;
  }
  if (!message) return;

  const kind = kindOf(message);
  const messageId = typeof message.id === "string" ? message.id : "";
  if (kind === "ai") {
    const text = contentToText(message.content);
    if (text) appendAiText(acc, messageId, text, true);
  } else if (kind === "tool") {
    applyToolMessage(acc.toolCalls, message);
  }
}

function applyUpdates(acc: StreamAccumulator, data: unknown): void {
  if (!isRec(data)) return;
  for (const [node, value] of Object.entries(data)) {
    if (node === "__error__" || node === "error") {
      const detail = errorToText(value);
      if (detail) acc.error = detail;
      continue;
    }
    if (!isRec(value)) continue;
    if (value.__error__ != null) {
      const detail = errorToText(value.__error__);
      if (detail) acc.error = detail;
    }

    const messages: Rec[] = [];
    if (Array.isArray(value.messages)) {
      for (const item of value.messages) {
        if (isRec(item)) messages.push(item);
      }
    }
    if (messages.length > 0) {
      for (const message of messages) applyFullMessage(acc, message);
    } else if (kindOf(value) !== "other") {
      applyFullMessage(acc, value);
    }
  }
}

function applyStreamError(acc: StreamAccumulator, data: unknown): void {
  let detail = "";
  if (typeof data === "string") {
    detail = data;
  } else if (isRec(data)) {
    detail =
      errorToText(data.detail) ||
      errorToText(data.message) ||
      errorToText(data.error) ||
      safeStringify(data);
  }
  acc.error = detail || "The run failed.";
}

/** Mutate the accumulator with one stream chunk from `runs.stream`. */
export function applyStreamChunk(acc: StreamAccumulator, chunk: StreamChunk): void {
  const event = chunk.event;
  // Events from nested subgraphs look like "messages|namespace"; skip them so the
  // top-level assistant reply stays readable.
  if (event.includes("|")) return;

  switch (event) {
    case "messages":
      applyMessageTuple(acc, chunk.data);
      break;
    case "updates":
      applyUpdates(acc, chunk.data);
      break;
    case "error":
      applyStreamError(acc, chunk.data);
      break;
    case "end":
      if (isRec(chunk.data) && chunk.data.status === "error" && !acc.error) {
        acc.error = "The run ended with an error.";
      }
      break;
    default:
      break;
  }
}

export function snapshotAccumulator(
  acc: StreamAccumulator,
  previous: UIMessage,
  streaming: boolean,
): UIMessage {
  return {
    ...previous,
    content: acc.content,
    toolCalls: acc.toolCalls.map((tc) => ({ ...tc })),
    error: acc.error,
    streaming,
  };
}

function extractMessages(values: unknown): Rec[] {
  if (Array.isArray(values)) return values.filter(isRec);
  if (isRec(values) && Array.isArray(values.messages)) {
    return values.messages.filter(isRec);
  }
  return [];
}

/** Convert a thread state's `values.messages` into renderable chat messages. */
export function historyToMessages(values: unknown): UIMessage[] {
  const raw = extractMessages(values);
  const out: UIMessage[] = [];

  raw.forEach((message, index) => {
    const kind = kindOf(message);
    const messageId = typeof message.id === "string" ? message.id : "";

    if (kind === "human") {
      const notification = deepAgentsNotification(message);
      if (notification) {
        const agentName =
          typeof notification.agent_name === "string" && notification.agent_name.trim()
            ? notification.agent_name.trim()
            : "unknown";
        const status =
          typeof notification.status === "string" && notification.status.trim()
            ? notification.status.trim()
            : "update";
        out.push({
          id: `${messageId || "notice"}-${index}`,
          role: "notice",
          content: `Async task ${agentName}: ${status}`,
          toolCalls: [],
        });
        return;
      }
      const text = contentToText(message.content);
      if (text) {
        out.push({
          id: `${messageId || "h"}-${index}`,
          role: "user",
          content: text,
          toolCalls: [],
        });
      }
      return;
    }

    if (kind === "ai") {
      const toolCalls: ToolCallView[] = [];
      const calls = extractToolCalls(message, messageId || `ai-${index}`);
      for (const call of calls) ensureToolCall(toolCalls, call);
      const text = contentToText(message.content);
      if (text || toolCalls.length > 0) {
        out.push({
          id: `${messageId || "a"}-${index}`,
          role: "assistant",
          content: text,
          toolCalls,
        });
      }
      return;
    }

    if (kind === "tool") {
      const toolCallId = typeof message.tool_call_id === "string" ? message.tool_call_id : "";
      const name = typeof message.name === "string" ? message.name : "";
      let attached: ToolCallView | undefined;
      for (let i = out.length - 1; i >= 0 && !attached; i -= 1) {
        const candidate = out[i];
        if (candidate.role !== "assistant") continue;
        attached = candidate.toolCalls.find(
          (tc) => (toolCallId && tc.id === toolCallId) || (!toolCallId && name && tc.name === name),
        );
      }
      const result = contentToDisplay(message.content);
      const status = message.status === "error" ? "error" : "done";
      if (attached) {
        attached.result = result;
        attached.status = status;
      } else {
        out.push({
          id: `tool-${index}`,
          role: "assistant",
          content: "",
          toolCalls: [
            {
              id: toolCallId || nextId("tc"),
              name: name || "tool",
              args: undefined,
              result,
              status,
            },
          ],
        });
      }
    }
  });

  return out;
}
