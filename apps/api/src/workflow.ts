import { z } from "zod";

export const workflowNodeSchema = z.object({
  id: z.string().min(1).max(80),
  type: z.enum(["trigger.manual", "trigger.gmail.new", "trigger.schedule", "logic.condition", "ai.summarize", "action.gmail.send", "action.slack.send", "action.discord.send", "action.sheets.append"]),
  label: z.string().min(1).max(100),
  config: z.record(z.string(), z.unknown()).default({})
});

export const workflowEdgeSchema = z.object({
  id: z.string().min(1).max(160),
  source: z.string().min(1),
  target: z.string().min(1),
  sourceHandle: z.enum(["true", "false"]).optional()
});

export const workflowDefinitionSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().max(500).default(""),
  nodes: z.array(workflowNodeSchema).min(1).max(30),
  connections: z.array(workflowEdgeSchema).max(60),
  status: z.enum(["draft", "active", "paused"]).default("draft")
});

export type WorkflowDefinition = z.infer<typeof workflowDefinitionSchema>;
export type WorkflowNode = z.infer<typeof workflowNodeSchema>;
export type WorkflowEdge = z.infer<typeof workflowEdgeSchema>;

export function validateGraph(nodes: WorkflowNode[], connections: WorkflowEdge[]): string | null {
  const ids = new Set(nodes.map((node) => node.id));
  if (ids.size !== nodes.length) return "Workflow node IDs must be unique.";
  for (const node of nodes) {
    if (node.type === "trigger.gmail.new") {
      const searchQuery = node.config.searchQuery;
      if (searchQuery !== undefined && (typeof searchQuery !== "string" || searchQuery.length > 500)) {
        return "Gmail search queries must be strings of 500 characters or fewer.";
      }
    }
    if (node.type === "trigger.schedule") {
      const interval = node.config.intervalMinutes ?? 60;
      if (typeof interval !== "number" || !Number.isInteger(interval) || interval < 1 || interval > 10_080) {
        return "Schedule intervals must be whole minutes between 1 and 10080.";
      }
    }
    if (node.type === "logic.condition") {
      const operator = node.config.operator ?? "contains";
      const value = node.config.value;
      if (!["contains", "equals", "not_contains", "is_empty", "is_not_empty"].includes(String(operator))) {
        return "Choose a supported condition operator.";
      }
      if (value !== undefined && (typeof value !== "string" || value.length > 5000)) {
        return "Condition values must be strings of 5000 characters or fewer.";
      }
    }
  }
  if (nodes.filter((node) => node.type.startsWith("trigger.")).length !== 1) {
    return "A workflow must have exactly one trigger.";
  }
  if (connections.some((edge) => !ids.has(edge.source) || !ids.has(edge.target))) {
    return "Every connection must point to an existing node.";
  }
  const conditionNodeIds = new Set(nodes.filter((node) => node.type === "logic.condition").map((node) => node.id));
  if (connections.some((edge) => edge.sourceHandle && !conditionNodeIds.has(edge.source))) {
    return "Only condition nodes can use true or false branch connections.";
  }
  for (const nodeId of conditionNodeIds) {
    const branches = connections.filter((edge) => edge.source === nodeId).map((edge) => edge.sourceHandle);
    if (branches.length !== 2 || branches.filter((branch) => branch === "true").length !== 1
      || branches.filter((branch) => branch === "false").length !== 1) {
      return "Each condition node must connect one true branch and one false branch.";
    }
  }
  if (connections.some((edge) => edge.source === edge.target)) return "A node cannot connect to itself.";

  const next = new Map<string, string[]>();
  const incoming = new Map<string, number>();
  for (const id of ids) {
    next.set(id, []);
    incoming.set(id, 0);
  }
  for (const edge of connections) {
    next.get(edge.source)?.push(edge.target);
    incoming.set(edge.target, (incoming.get(edge.target) ?? 0) + 1);
  }
  const ready = [...ids].filter((id) => incoming.get(id) === 0);
  const ordered: string[] = [];
  while (ready.length) {
    const id = ready.shift()!;
    ordered.push(id);
    for (const target of next.get(id) ?? []) {
      const count = (incoming.get(target) ?? 1) - 1;
      incoming.set(target, count);
      if (count === 0) ready.push(target);
    }
  }
  if (ordered.length !== nodes.length) return "Workflow connections cannot contain a cycle.";
  const triggerId = nodes.find((node) => node.type.startsWith("trigger."))?.id;
  const reachable = new Set<string>();
  const pending = triggerId ? [triggerId] : [];
  while (pending.length) {
    const id = pending.pop()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    pending.push(...(next.get(id) ?? []));
  }
  if (reachable.size !== nodes.length) return "Every workflow step must be connected to the trigger.";
  return null;
}

export function evaluateCondition(input: string, operator: string, value: string): boolean {
  const normalizedInput = input.trim().toLocaleLowerCase();
  const normalizedValue = value.trim().toLocaleLowerCase();
  switch (operator) {
    case "contains": return normalizedInput.includes(normalizedValue);
    case "equals": return normalizedInput === normalizedValue;
    case "not_contains": return !normalizedInput.includes(normalizedValue);
    case "is_empty": return normalizedInput.length === 0;
    case "is_not_empty": return normalizedInput.length > 0;
    default: throw new Error("Choose a supported condition operator.");
  }
}

export function orderNodes(nodes: WorkflowNode[], connections: WorkflowEdge[]): WorkflowNode[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const incoming = new Map(nodes.map((node) => [node.id, 0]));
  for (const edge of connections) incoming.set(edge.target, (incoming.get(edge.target) ?? 0) + 1);
  const ready = nodes.filter((node) => incoming.get(node.id) === 0);
  const ordered: WorkflowNode[] = [];
  while (ready.length) {
    const node = ready.shift()!;
    ordered.push(node);
    for (const edge of connections.filter((item) => item.source === node.id)) {
      const count = (incoming.get(edge.target) ?? 1) - 1;
      incoming.set(edge.target, count);
      if (count === 0) {
        const target = byId.get(edge.target);
        if (target) ready.push(target);
      }
    }
  }
  return ordered;
}
