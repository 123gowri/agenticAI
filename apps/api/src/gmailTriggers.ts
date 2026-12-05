import {
  createExecution,
  getExecutionByTriggerEvent,
  getGmailTriggerCursor,
  listActiveGmailWorkflows,
  saveGmailTriggerCursor
} from "./models.js";
import { getGmailHistoryId, getNewGmailMessages } from "./integrations.js";
import { executionQueue } from "./queue.js";

const pollIntervalMs = 30_000;
let pollTimer: NodeJS.Timeout | undefined;
let polling = false;
const reportedErrors = new Map<string, string>();

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

function gmailInput(message: {
  from: string;
  to: string;
  subject: string;
  date: string;
  snippet: string;
  body: string;
}): string {
  return [
    `From: ${message.from}`,
    `To: ${message.to}`,
    `Subject: ${message.subject}`,
    `Date: ${message.date}`,
    "",
    (message.body || message.snippet).slice(0, 16_000)
  ].join("\n");
}

function isExpiredHistoryError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 404;
}

async function pollWorkflow(workflow: Awaited<ReturnType<typeof listActiveGmailWorkflows>>[number]): Promise<void> {
  const trigger = workflow.nodes.find((node) => node.type === "trigger.gmail.new");
  if (!trigger) return;

  const cursor = await getGmailTriggerCursor(workflow.userId, workflow._id, trigger.id);
  if (!cursor) {
    const historyId = await getGmailHistoryId(workflow.userId);
    await saveGmailTriggerCursor({ userId: workflow.userId, workflowId: workflow._id, nodeId: trigger.id, historyId });
    return;
  }

  let batch: Awaited<ReturnType<typeof getNewGmailMessages>>;
  try {
    const searchQuery = typeof trigger.config.searchQuery === "string" && trigger.config.searchQuery.trim()
      ? trigger.config.searchQuery.trim()
      : "in:inbox";
    batch = await getNewGmailMessages(workflow.userId, cursor.historyId, searchQuery);
  } catch (error) {
    if (!isExpiredHistoryError(error)) throw error;
    const historyId = await getGmailHistoryId(workflow.userId);
    await saveGmailTriggerCursor({ userId: workflow.userId, workflowId: workflow._id, nodeId: trigger.id, historyId });
    console.warn(`Gmail trigger cursor expired for workflow ${workflow._id}; polling resumed from the current mailbox position.`);
    return;
  }

  for (const message of batch.messages) {
    let execution;
    try {
      execution = await createExecution({
        userId: workflow.userId,
        workflowId: workflow._id,
        workflowName: workflow.name,
        triggerEventId: `${trigger.id}:${message.id}`,
        status: "queued",
        input: gmailInput(message),
        tasks: workflow.nodes.map((node) => ({
          nodeId: node.id,
          taskName: node.label,
          taskType: node.type,
          status: "pending"
        }))
      });
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      execution = await getExecutionByTriggerEvent(
        workflow.userId,
        workflow._id,
        `${trigger.id}:${message.id}`
      );
      if (!execution || execution.status !== "queued") continue;
    }

    await executionQueue.add("execute-workflow", {
      executionId: execution._id,
      workflowId: workflow._id,
      userId: workflow.userId,
      input: execution.input
    }, { attempts: 3, backoff: { delay: 1500 } });
  }

  await saveGmailTriggerCursor({
    userId: workflow.userId,
    workflowId: workflow._id,
    nodeId: trigger.id,
    historyId: batch.historyId
  });
}

export async function pollGmailTriggers(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    const workflows = await listActiveGmailWorkflows();
    for (const workflow of workflows) {
      try {
        await pollWorkflow(workflow);
        reportedErrors.delete(workflow._id);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown Gmail polling error.";
        if (reportedErrors.get(workflow._id) !== message) {
          console.error(`Gmail trigger failed for workflow ${workflow._id}: ${message}`);
          reportedErrors.set(workflow._id, message);
        }
      }
    }
  } catch (error) {
    console.error(
      "Gmail trigger polling cycle failed:",
      error instanceof Error ? error.message : "Unknown polling error."
    );
  } finally {
    polling = false;
  }
}

export function startGmailTriggerPolling(): () => void {
  if (pollTimer) return () => stopGmailTriggerPolling();
  void pollGmailTriggers();
  pollTimer = setInterval(() => void pollGmailTriggers(), pollIntervalMs);
  return () => stopGmailTriggerPolling();
}

export function stopGmailTriggerPolling(): void {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = undefined;
}
