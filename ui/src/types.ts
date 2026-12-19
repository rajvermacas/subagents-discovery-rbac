export interface User {
  id: string;
  name: string;
  roles: string[];
}

export interface Session {
  token: string;
  user: User;
}

export interface CatalogTool {
  name: string;
  description: string;
  required_role: string | null;
}

export interface Catalog {
  tools: CatalogTool[];
  models: string[];
}

export type SubagentMode = "blocking" | "async";

export interface Subagent {
  assistantId: string;
  name: string;
  description: string;
  systemPrompt: string;
  model: string;
  tools: string[];
  owner: string;
  roles: string[];
  mode: SubagentMode;
}

export interface CreateSubagentInput {
  name: string;
  description: string;
  system_prompt: string;
  model: string;
  tools: string[];
  roles: string[];
  mode: SubagentMode;
}

export interface ThreadSummary {
  id: string;
  target: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export type ToolCallStatus = "running" | "done" | "error";

export interface ToolCallView {
  id: string;
  name: string;
  args: unknown;
  result?: string;
  status: ToolCallStatus;
}

export interface UIMessage {
  id: string;
  role: "user" | "assistant" | "notice";
  content: string;
  toolCalls: ToolCallView[];
  streaming?: boolean;
  error?: string | null;
}

export interface StreamChunk {
  event: string;
  data: unknown;
}
