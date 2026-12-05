import { randomUUID } from "node:crypto";
import { markExecutionFailed } from "./models.js";
import { executeWorkflow } from "./worker.js";

export interface ExecutionJob {
  executionId: string;
  workflowId: string;
  userId: string;
  input: string;
}

interface QueueOptions {
  attempts?: number;
  backoff?: { delay: number };
}

interface PendingJob {
  data: ExecutionJob;
  options: QueueOptions;
}

const pending: PendingJob[] = [];
const concurrency = 5;
let active = 0;

async function runWithRetries(job: PendingJob): Promise<void> {
  const attempts = Math.max(1, job.options.attempts ?? 1);
  const baseDelay = job.options.backoff?.delay ?? 0;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await executeWorkflow(job.data);
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Workflow execution failed.";
      console.error(`Execution ${job.data.executionId} attempt ${attempt} failed: ${message}`);
      if (attempt === attempts) {
        await markExecutionFailed(job.data.executionId, message);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, baseDelay * 2 ** (attempt - 1)));
    }
  }
}

function drainQueue(): void {
  while (active < concurrency && pending.length) {
    const job = pending.shift();
    if (!job) return;
    active += 1;
    void runWithRetries(job).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "Unknown queue failure.";
      console.error(`Could not persist final status for execution ${job.data.executionId}: ${message}`);
    }).finally(() => {
      active -= 1;
      drainQueue();
    });
  }
}

export const executionQueue = {
  async add(_name: string, data: ExecutionJob, options: QueueOptions = {}): Promise<{ id: string }> {
    const id = randomUUID();
    pending.push({ data, options });
    drainQueue();
    return { id };
  }
};
