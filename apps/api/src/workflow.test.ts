import test from "node:test";
import assert from "node:assert/strict";
import { evaluateCondition, orderNodes, validateGraph, type WorkflowEdge, type WorkflowNode } from "./workflow.js";

const nodes: WorkflowNode[] = [
  { id: "trigger", type: "trigger.manual", label: "Start", config: {} },
  { id: "summarize", type: "ai.summarize", label: "Summarize", config: {} },
  { id: "email", type: "action.gmail.send", label: "Send", config: {} }
];
const connections: WorkflowEdge[] = [
  { id: "one", source: "trigger", target: "summarize" },
  { id: "two", source: "summarize", target: "email" }
];

test("accepts a connected workflow and orders nodes from the trigger", () => {
  assert.equal(validateGraph(nodes, connections), null);
  assert.deepEqual(orderNodes(nodes, connections).map((node) => node.id), ["trigger", "summarize", "email"]);
});

test("rejects cyclic and disconnected workflow steps", () => {
  assert.equal(validateGraph(nodes, [
    ...connections,
    { id: "cycle", source: "email", target: "summarize" }
  ]), "Workflow connections cannot contain a cycle.");
  assert.equal(validateGraph(nodes, [connections[0]!]), "Every workflow step must be connected to the trigger.");
});

test("requires exactly one trigger and rejects references to missing nodes", () => {
  assert.equal(validateGraph(nodes.slice(1), []), "A workflow must have exactly one trigger.");
  assert.equal(validateGraph(nodes, [{ id: "bad", source: "trigger", target: "missing" }]), "Every connection must point to an existing node.");
});

test("accepts Gmail as a workflow trigger and validates its search query", () => {
  const gmailNodes: WorkflowNode[] = [
    { id: "gmail", type: "trigger.gmail.new", label: "New email", config: { searchQuery: "in:inbox" } },
    { id: "summary", type: "ai.summarize", label: "Summarize", config: {} }
  ];
  assert.equal(validateGraph(gmailNodes, [{ id: "edge", source: "gmail", target: "summary" }]), null);
  assert.equal(
    validateGraph([{ ...gmailNodes[0]!, config: { searchQuery: 123 } }, gmailNodes[1]!], [{ id: "edge", source: "gmail", target: "summary" }]),
    "Gmail search queries must be strings of 500 characters or fewer."
  );
});

test("accepts recurring schedule triggers and rejects invalid intervals", () => {
  const scheduledNodes: WorkflowNode[] = [
    { id: "schedule", type: "trigger.schedule", label: "Every 15 minutes", config: { intervalMinutes: 15 } },
    { id: "summary", type: "ai.summarize", label: "Summarize", config: {} }
  ];
  assert.equal(validateGraph(scheduledNodes, [{ id: "edge", source: "schedule", target: "summary" }]), null);
  assert.equal(
    validateGraph([{ ...scheduledNodes[0]!, config: { intervalMinutes: 0 } }, scheduledNodes[1]!], [{ id: "edge", source: "schedule", target: "summary" }]),
    "Schedule intervals must be whole minutes between 1 and 10080."
  );
});

test("validates condition branches and evaluates supported comparisons", () => {
  const conditionNodes: WorkflowNode[] = [
    { id: "trigger", type: "trigger.manual", label: "Start", config: {} },
    { id: "condition", type: "logic.condition", label: "Contains urgent", config: { operator: "contains", value: "urgent" } },
    { id: "yes", type: "action.slack.send", label: "Notify", config: {} },
    { id: "no", type: "action.discord.send", label: "Fallback", config: {} }
  ];
  const conditionEdges: WorkflowEdge[] = [
    { id: "start", source: "trigger", target: "condition" },
    { id: "yes", source: "condition", target: "yes", sourceHandle: "true" },
    { id: "no", source: "condition", target: "no", sourceHandle: "false" }
  ];
  assert.equal(validateGraph(conditionNodes, conditionEdges), null);
  assert.equal(validateGraph(conditionNodes, conditionEdges.slice(0, 2)), "Each condition node must connect one true branch and one false branch.");
  assert.equal(evaluateCondition("URGENT: deadline", "contains", "urgent"), true);
  assert.equal(evaluateCondition("done", "equals", "Done"), true);
  assert.equal(evaluateCondition("", "is_empty", ""), true);
});
