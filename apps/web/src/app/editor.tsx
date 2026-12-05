"use client";

import { useCallback, useMemo, useState } from "react";
import {
  addEdge,
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
  type NodeProps
} from "@xyflow/react";
import type { Workflow, WorkflowEdge, WorkflowNode } from "@/lib/api";
import { ThemeToggle } from "@/lib/theme";

interface EditorProps {
  existing?: Workflow | null;
  seed?: { name: string; description: string; nodes: WorkflowNode[]; connections: WorkflowEdge[] };
  onSave: (workflow: { name: string; description: string; nodes: WorkflowNode[]; connections: WorkflowEdge[] }) => Promise<void>;
  onClose: () => void;
}

const kinds: Array<{ type: WorkflowNode["type"]; title: string; color: string }> = [
  { type: "trigger.manual", title: "Manual trigger", color: "violet" },
  { type: "trigger.gmail.new", title: "New Gmail message", color: "red" },
  { type: "trigger.schedule", title: "Scheduled trigger", color: "blue" },
  { type: "logic.condition", title: "Condition", color: "orange" },
  { type: "ai.summarize", title: "AI summarize", color: "blue" },
  { type: "action.gmail.send", title: "Send Gmail", color: "red" },
  { type: "action.slack.send", title: "Send Slack message", color: "blue" },
  { type: "action.discord.send", title: "Send Discord message", color: "violet" },
  { type: "action.sheets.append", title: "Add to Sheets", color: "green" }
];

interface FlowNodeData extends Record<string, unknown> {
  label: string;
  kind: WorkflowNode["type"];
  config: Record<string, unknown>;
}

interface ConfigField {
  key: string;
  label: string;
  placeholder: string;
  options?: Array<{ value: string; label: string }>;
}

function ConditionFlowNode({ data }: NodeProps<Node<FlowNodeData>>) {
  return <div className="condition-flow-node">
    <Handle type="target" position={Position.Top} />
    <strong>{data.label}</strong>
    <div className="condition-outputs">
      <span>True<Handle type="source" position={Position.Bottom} id="true" style={{ left: "28%" }} /></span>
      <span>False<Handle type="source" position={Position.Bottom} id="false" style={{ left: "72%" }} /></span>
    </div>
  </div>;
}

const flowNodeTypes = { condition: ConditionFlowNode };

function toFlow(nodes: WorkflowNode[]): Node[] {
  return nodes.map((node, index) => ({
    id: node.id,
    type: node.type === "logic.condition" ? "condition" : "default",
    position: { x: 100 + (index % 3) * 270, y: 80 + Math.floor(index / 3) * 170 },
    data: { label: node.label, kind: node.type, config: node.config },
    className: `flow-node node-${node.type.split(".").pop()}`
  }));
}

function fromFlow(nodes: Node[]): WorkflowNode[] {
  return nodes.map((node) => ({
    id: node.id,
    type: node.data.kind as WorkflowNode["type"],
    label: String(node.data.label),
    config: (node.data.config ?? {}) as Record<string, unknown>
  }));
}

export function WorkflowEditor({ existing, seed, onSave, onClose }: EditorProps) {
  const initialNodes = existing?.nodes ?? seed?.nodes ?? [
    { id: crypto.randomUUID(), type: "trigger.manual" as const, label: "Manual trigger", config: {} }
  ];
  const initialEdges = existing?.connections ?? seed?.connections ?? [];
  const [nodes, setNodes, onNodesChange] = useNodesState(toFlow(initialNodes));
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initialEdges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.sourceHandle,
    animated: true
  })));
  const [name, setName] = useState(existing?.name ?? seed?.name ?? "Untitled workflow");
  const [description, setDescription] = useState(existing?.description ?? seed?.description ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const selectedNode = nodes.find((node) => node.selected);

  const onConnect = useCallback((connection: Connection) => {
    setEdges((current) => addEdge({ ...connection, id: crypto.randomUUID(), animated: true }, current));
  }, [setEdges]);

  const addNode = (kind: WorkflowNode["type"]) => {
    const meta = kinds.find((item) => item.type === kind)!;
    const id = crypto.randomUUID();
    const index = nodes.length;
    setNodes((current) => [...current, {
      id,
      type: kind === "logic.condition" ? "condition" : "default",
      position: { x: 100 + (index % 3) * 270, y: 80 + Math.floor(index / 3) * 170 },
      data: { label: meta.title, kind, config: {} },
      className: `flow-node node-${kind.split(".").pop()}`
    }]);
  };

  const updateSelected = (key: string, value: string) => {
    if (!selectedNode) return;
    setNodes((current) => current.map((node) => {
      if (node.id !== selectedNode.id) return node;
      const config = (node.data.config ?? {}) as Record<string, unknown>;
      return {
        ...node,
        data: key === "label"
          ? { ...node.data, label: value }
          : { ...node.data, config: { ...config, [key]: value } }
      };
    }));
  };

  const selectedKind = selectedNode?.data.kind as WorkflowNode["type"] | undefined;
  const selectedConfig = (selectedNode?.data.config ?? {}) as Record<string, unknown>;
  const configFields = useMemo<ConfigField[]>(() => {
    switch (selectedKind) {
      case "trigger.gmail.new": return [
        { key: "searchQuery", label: "Gmail search query", placeholder: "in:inbox (optional)" }
      ];
      case "trigger.schedule": return [
        { key: "intervalMinutes", label: "Run every (minutes)", placeholder: "60" }
      ];
      case "logic.condition": return [
        {
          key: "operator",
          label: "Condition",
          placeholder: "contains",
          options: [
            { value: "contains", label: "Contains" },
            { value: "equals", label: "Equals" },
            { value: "not_contains", label: "Does not contain" },
            { value: "is_empty", label: "Is empty" },
            { value: "is_not_empty", label: "Is not empty" }
          ]
        },
        { key: "value", label: "Text to check", placeholder: "Enter the text to match" }
      ];
      case "ai.summarize": return [{ key: "instruction", label: "Additional instructions", placeholder: "Focus on decisions and deadlines" }];
      case "action.gmail.send": return [
        { key: "to", label: "Recipient email", placeholder: "name@example.com" },
        { key: "subject", label: "Subject", placeholder: "Workflow update" },
        { key: "body", label: "Message (optional)", placeholder: "Leave blank to use the previous step's result" }
      ];
      case "action.slack.send":
      case "action.discord.send": return [
        { key: "message", label: "Message (optional)", placeholder: "Leave blank to send the previous step's result" }
      ];
      case "action.sheets.append": return [
        { key: "spreadsheetId", label: "Spreadsheet ID", placeholder: "ID from the Google Sheets URL" },
        { key: "range", label: "Sheet and range", placeholder: "Sheet1!A:Z" },
        { key: "values", label: "Values (comma-separated)", placeholder: "Leave blank to append the previous result" }
      ];
      default: return [];
    }
  }, [selectedKind]);

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const nextNodes = fromFlow(nodes);
      const nextConnections: WorkflowEdge[] = edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle === "true" ? "true" : edge.sourceHandle === "false" ? "false" : undefined
      }));
      const normalized = nextNodes.map((node) => {
        if (node.type === "trigger.schedule") {
          const interval = Number(node.config.intervalMinutes ?? 60);
          if (!Number.isInteger(interval) || interval < 1 || interval > 10_080) {
            throw new Error("Schedule interval must be a whole number between 1 and 10080 minutes.");
          }
          return { ...node, config: { ...node.config, intervalMinutes: interval } };
        }
        if (node.type === "action.sheets.append" && typeof node.config.values === "string") {
          return {
            ...node,
            config: {
              ...node.config,
              values: node.config.values.trim() ? node.config.values.split(",").map((value) => value.trim()) : []
            }
          };
        }
        return node;
      });
      await onSave({ name: name.trim(), description, nodes: normalized, connections: nextConnections });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save this workflow.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="editor-shell">
      <header className="editor-topbar">
        <button className="icon-button" onClick={onClose} aria-label="Close editor">←</button>
        <div className="editor-title">
          <input value={name} onChange={(event) => setName(event.target.value)} aria-label="Workflow name" />
          <span>{existing ? "Editing workflow" : "New workflow"} · Changes are saved to your workspace</span>
        </div>
        <ThemeToggle />
        <button className="button button-primary" onClick={() => void save()} disabled={saving}>
          {saving ? "Saving…" : "Save workflow"}
        </button>
      </header>
      <div className="editor-content">
        <aside className="node-library">
          <div className="panel-heading">BUILDING BLOCKS</div>
          <p>Click a step to add it to your canvas, then connect it to the flow.</p>
          {kinds.map((kind) => (
            <button key={kind.type} className="library-item" onClick={() => addNode(kind.type)}>
              <span className={`step-icon ${kind.color}`}>{kind.type.startsWith("trigger") ? "▶" : kind.type.startsWith("ai") ? "✦" : kind.type.includes("gmail") ? "✉" : "▦"}</span>
              <span>{kind.title}</span><b>+</b>
            </button>
          ))}
          <div className="library-note"><strong>How to connect</strong><br />Drag from a node handle to the next step. Select a step to configure it.</div>
        </aside>
        <main className="canvas-area">
          {error && <div className="toast error editor-toast">{error}</div>}
          <ReactFlow nodes={nodes} edges={edges} nodeTypes={flowNodeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
            onConnect={onConnect} fitView fitViewOptions={{ padding: 0.3 }} deleteKeyCode={["Backspace", "Delete"]}>
            <Background color="#252a37" gap={24} />
            <Controls />
            <MiniMap nodeColor={(node) => node.className?.includes("ai") ? "#8074e8" : "#596173"} maskColor="rgba(13,15,22,.75)" />
          </ReactFlow>
        </main>
        <aside className="inspector">
          <div className="panel-heading">STEP CONFIGURATION</div>
          {selectedNode ? (
            <>
              <label className="field-label">Step name<input value={String(selectedNode.data.label)} onChange={(event) => updateSelected("label", event.target.value)} /></label>
              {configFields.map((field) => {
                const current = field.key === "values" && Array.isArray(selectedConfig.values)
                  ? selectedConfig.values.join(", ")
                  : String(selectedConfig[field.key] ?? "");
                return <label className="field-label" key={field.key}>{field.label}
                  {field.options
                    ? <select value={current || field.placeholder} onChange={(event) => updateSelected(field.key, event.target.value)}>
                      {field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                    : field.key === "body" || field.key === "instruction" || field.key === "message"
                    ? <textarea value={current} placeholder={field.placeholder} onChange={(event) => updateSelected(field.key, event.target.value)} rows={4} />
                    : <input value={current} placeholder={field.placeholder} onChange={(event) => updateSelected(field.key, event.target.value)} />}
                </label>;
              })}
              {selectedKind === "trigger.manual" && <div className="helper-callout">Provide any input text when you run this workflow. The next step receives it.</div>}
              {selectedKind === "trigger.gmail.new" && <div className="helper-callout">Polls Gmail for new matching messages every 30 seconds. Activate this workflow and connect Google to enable it. Changes to Gmail permissions may require reconnecting Google.</div>}
              {selectedKind === "trigger.schedule" && <div className="helper-callout">Runs at the selected interval while this workflow is active. The first run occurs after one full interval.</div>}
              {selectedKind === "logic.condition" && <div className="helper-callout">Connect both outputs to steps: the selected branch runs and the other branch is skipped.</div>}
            </>
          ) : (
            <div className="inspector-empty"><span>◈</span><strong>Select a workflow step</strong><p>Configure its name and any required integration details here.</p></div>
          )}
          <div className="description-field">
            <label className="field-label">Description<textarea rows={3} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What does this automation do?" /></label>
          </div>
        </aside>
      </div>
    </div>
  );
}
