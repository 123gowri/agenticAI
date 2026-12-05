export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export interface WorkflowNode {
  id: string;
  type: "trigger.manual" | "trigger.gmail.new" | "trigger.schedule" | "logic.condition" | "ai.summarize" | "action.gmail.send" | "action.slack.send" | "action.discord.send" | "action.sheets.append";
  label: string;
  config: Record<string, unknown>;
}

export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: "true" | "false";
}

export interface Workflow {
  _id: string;
  userId: string;
  teamId?: string;
  name: string;
  description: string;
  nodes: WorkflowNode[];
  connections: WorkflowEdge[];
  status: "draft" | "active" | "paused";
  createdAt: string;
  updatedAt: string;
}

export interface TaskRecord {
  nodeId: string;
  taskName: string;
  taskType: string;
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  input?: unknown;
  output?: unknown;
  error?: string;
}

export interface Execution {
  _id: string;
  workflowId: string;
  workflowName: string;
  status: "queued" | "running" | "completed" | "failed";
  startedAt?: string;
  completedAt?: string;
  duration?: number;
  error?: string;
  tasks: TaskRecord[];
  createdAt: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
}

export interface TeamMember {
  userId: string;
  name: string;
  email: string;
  role: "owner" | "member";
}

export interface Team {
  _id: string;
  name: string;
  ownerUserId: string;
  members: TeamMember[];
  createdAt: string;
  updatedAt: string;
}

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

export async function api<T>(path: string, token?: string | null, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(`${API_URL}/api${path}`, { ...init, headers });
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new ApiError(body.error ?? `Request failed (${response.status}).`, response.status);
  return body as T;
}
