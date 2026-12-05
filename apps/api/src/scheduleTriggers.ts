import {
  createExecution,
  getExecutionByTriggerEvent,
  getScheduleTriggerCursor,
  listActiveScheduledWorkflows,
  saveScheduleTriggerCursor
} from "./models.js";
import { executionQueue } from "./queue.js";

const pollIntervalMs = 30_000;
let pollTimer: NodeJS.Timeout | undefined;
let polling = false;

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

function intervalFor(node: { config: Record<string, unknown> }): number {
  const interval = node.config.intervalMinutes ?? 60;
  if (typeof interval !== "number" || !Number.isInteger(interval) || interval < 1 || interval > 10_080) {
    throw new Error("Schedule interval must be a whole number between 1 and 10080 minutes.");
  }
  return interval;
}

async function enqueueScheduledRun(
  workflow: Awaited<ReturnType<typeof listActiveScheduledWorkflows>>[number],
  triggerEventId: string
): Promise<void> {
  let execution;
  try {
    execution = await createExecution({
      userId: workflow.userId,
      workflowId: workflow._id,
      workflowName: workflow.name,
      triggerEventId,
      status: "queued",
      input: "",
      tasks: workflow.nodes.map((node) => ({
        nodeId: node.id,
        taskName: node.label,
        taskType: node.type,
        status: "pending"
      }))
    });
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    execution = await getExecutionByTriggerEvent(workflow.userId, workflow._id, triggerEventId);
    if (!execution || execution.status !== "queued") return;
  }
  await executionQueue.add("execute-workflow", {
    executionId: execution._id,
    workflowId: workflow._id,
    userId: workflow.userId,
    input: execution.input
  }, { attempts: 3, backoff: { delay: 1500 } });
}

export async function pollScheduledWorkflows(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    const workflows = await listActiveScheduledWorkflows();
    for (const workflow of workflows) {
      try {
        const trigger = workflow.nodes.find((node) => node.type === "trigger.schedule");
        if (!trigger) continue;
        const intervalMinutes = intervalFor(trigger);
        const intervalMs = intervalMinutes * 60_000;
        const cursor = await getScheduleTriggerCursor(workflow.userId, workflow._id, trigger.id);
        if (!cursor) {
          await saveScheduleTriggerCursor({
            userId: workflow.userId,
            workflowId: workflow._id,
            nodeId: trigger.id,
            nextRunAt: new Date(Date.now() + intervalMs)
          });
          continue;
        }
        if (cursor.nextRunAt.getTime() > Date.now()) continue;

        const scheduledFor = cursor.nextRunAt;
        const missedIntervals = Math.floor((Date.now() - scheduledFor.getTime()) / intervalMs) + 1;
        const nextRunAt = new Date(scheduledFor.getTime() + missedIntervals * intervalMs);
        await enqueueScheduledRun(workflow, `${trigger.id}:${scheduledFor.toISOString()}`);
        await saveScheduleTriggerCursor({
          userId: workflow.userId,
          workflowId: workflow._id,
          nodeId: trigger.id,
          nextRunAt
        });
      } catch (error) {
        console.error(
          `Scheduled trigger failed for workflow ${workflow._id}:`,
          error instanceof Error ? error.message : "Unknown schedule error."
        );
      }
    }
  } catch (error) {
    console.error(
      "Scheduled workflow polling cycle failed:",
      error instanceof Error ? error.message : "Unknown polling error."
    );
  } finally {
    polling = false;
  }
}

export function startSchedulePolling(): () => void {
  if (pollTimer) return () => stopSchedulePolling();
  void pollScheduledWorkflows();
  pollTimer = setInterval(() => void pollScheduledWorkflows(), pollIntervalMs);
  return () => stopSchedulePolling();
}

export function stopSchedulePolling(): void {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = undefined;
}
