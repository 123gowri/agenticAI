import { summarize } from "./ai.js";
import { appendSheet, sendDiscordMessage, sendGmail, sendSlackMessage } from "./integrations.js";
import { getExecutionForWorker, getWorkflow, saveExecution } from "./models.js";
import type { ExecutionJob } from "./queue.js";
import { evaluateCondition, orderNodes, validateGraph, workflowDefinitionSchema } from "./workflow.js";

export async function executeWorkflow(job: ExecutionJob): Promise<void> {
  const { executionId, workflowId, userId, input } = job;
  const execution = await getExecutionForWorker(executionId);
  if (!execution) throw new Error("Execution record was not found.");
  const workflowDoc = await getWorkflow(workflowId, userId);
  if (!workflowDoc) throw new Error("Workflow was not found or access was denied.");
  const workflow = workflowDefinitionSchema.parse({
    name: workflowDoc.name,
    description: workflowDoc.description,
    nodes: workflowDoc.nodes,
    connections: workflowDoc.connections,
    status: workflowDoc.status
  });
  const graphError = validateGraph(workflow.nodes, workflow.connections);
  if (graphError) throw new Error(graphError);

  execution.status = "running";
  execution.startedAt = new Date();
  execution.error = undefined;
  await saveExecution(execution);
  let context = input;

  try {
    const triggerId = workflow.nodes.find((node) => node.type.startsWith("trigger."))?.id;
    if (!triggerId) throw new Error("Workflow has no trigger.");
    const reachable = new Set([triggerId]);

    for (const node of orderNodes(workflow.nodes, workflow.connections)) {
      const task = execution.tasks.find((item) => item.nodeId === node.id);
      if (!task) throw new Error(`Execution task ${node.id} was not initialized.`);

      if (!reachable.has(node.id)) {
        task.status = "skipped";
        task.output = undefined;
        task.error = undefined;
        task.completedAt = new Date();
        await saveExecution(execution);
        continue;
      }

      if (node.type === "logic.condition") {
        let branch: "true" | "false";
        if (task.status === "completed" && (task.output === "true" || task.output === "false")) {
          branch = task.output;
        } else {
          task.status = "running";
          task.startedAt = new Date();
          task.error = undefined;
          task.input = context;
          await saveExecution(execution);
          try {
            const operator = String(node.config.operator ?? "contains");
            const value = typeof node.config.value === "string" ? node.config.value : "";
            branch = evaluateCondition(context, operator, value) ? "true" : "false";
            task.status = "completed";
            task.output = branch;
            task.completedAt = new Date();
            await saveExecution(execution);
          } catch (error) {
            task.status = "failed";
            task.error = error instanceof Error ? error.message : "Condition evaluation failed.";
            task.completedAt = new Date();
            await saveExecution(execution);
            throw error;
          }
        }
        for (const edge of workflow.connections) {
          if (edge.source === node.id && edge.sourceHandle === branch) reachable.add(edge.target);
        }
        continue;
      }

      if (task.status === "completed") {
        if (typeof task.output === "string") context = task.output;
        for (const edge of workflow.connections) {
          if (edge.source === node.id) reachable.add(edge.target);
        }
        continue;
      }
      task.status = "running";
      task.startedAt = new Date();
      task.error = undefined;
      task.input = context;
      await saveExecution(execution);

      try {
        switch (node.type) {
          case "trigger.manual":
          case "trigger.gmail.new":
          case "trigger.schedule":
            break;
          case "ai.summarize":
            context = await summarize(context, String(node.config.instruction ?? ""));
            break;
          case "action.gmail.send": {
            const to = String(node.config.to ?? "");
            const subject = String(node.config.subject ?? "AgentFlow workflow update");
            const configuredBody = String(node.config.body ?? "");
            const body = configuredBody.trim() ? configuredBody : context;
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new Error("Configure a valid recipient email address.");
            context = `Email sent (${await sendGmail(userId, to, subject, body)}).`;
            break;
          }
          case "action.slack.send":
            context = await sendSlackMessage(userId, String(node.config.message ?? "").trim() || context);
            break;
          case "action.discord.send":
            context = await sendDiscordMessage(userId, String(node.config.message ?? "").trim() || context);
            break;
          case "action.sheets.append": {
            const spreadsheetId = String(node.config.spreadsheetId ?? "");
            const range = String(node.config.range ?? "Sheet1!A:Z");
            const values = Array.isArray(node.config.values)
              ? node.config.values.map(String)
              : [context];
            if (!/^[a-zA-Z0-9_-]{20,}$/.test(spreadsheetId)) throw new Error("Configure a valid Google spreadsheet ID.");
            if (!values.length || values.length > 50) throw new Error("Google Sheets values must contain between 1 and 50 cells.");
            context = `Added ${await appendSheet(userId, spreadsheetId, range, values)} row(s) to Google Sheets.`;
            break;
          }
        }
        task.status = "completed";
        task.output = context;
        task.completedAt = new Date();
        await saveExecution(execution);
        for (const edge of workflow.connections) {
          if (edge.source === node.id) reachable.add(edge.target);
        }
      } catch (error) {
        task.status = "failed";
        task.error = error instanceof Error ? error.message : "Task failed.";
        task.completedAt = new Date();
        await saveExecution(execution);
        throw error;
      }
    }

    execution.status = "completed";
    execution.completedAt = new Date();
    execution.duration = execution.startedAt ? execution.completedAt.getTime() - execution.startedAt.getTime() : 0;
    await saveExecution(execution);
  } catch (error) {
    execution.error = error instanceof Error ? error.message : "Workflow execution failed.";
    await saveExecution(execution);
    throw error;
  }
}
