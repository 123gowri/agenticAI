import { Router, type Response } from "express";
import bcrypt from "bcryptjs";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { generateWorkflow, generationPromptSchema } from "./ai.js";
import { createToken, requireAuth, type AuthRequest } from "./auth.js";
import {
  completeGoogleAuthorization,
  getGmailHistoryId,
  googleAuthorizationUrl,
  isAllowedWebhookUrl,
  saveWebhookIntegration,
  type WebhookService
} from "./integrations.js";
import {
  createExecution,
  addTeamMember,
  createTeam,
  createUser,
  createWorkflow,
  deleteTeam,
  deleteIntegration,
  deleteWorkflow,
  findUserByEmail,
  findUserById,
  getExecution,
  getIntegration,
  getGmailTriggerCursor,
  getOwnedWorkflow,
  getTeamForUser,
  getWorkflow,
  listTeamsForUser,
  listExecutions,
  listWorkflows,
  removeTeamMember,
  saveIntegration,
  saveGmailTriggerCursor,
  saveScheduleTriggerCursor,
  setWorkflowTeam,
  updateWorkflow
} from "./models.js";
import { executionQueue } from "./queue.js";
import { validateGraph, workflowDefinitionSchema } from "./workflow.js";

export const apiRouter = Router();
const authRouter = Router();
const workflowsRouter = Router();
const executionRouter = Router();
const integrationsRouter = Router();
const teamsRouter = Router();

const registerSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(128)
});
const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128)
});
const executeSchema = z.object({ input: z.string().max(20_000).default("") });
const webhookSchema = z.object({ webhookUrl: z.string().url().max(2048) });
const teamSchema = z.object({ name: z.string().trim().min(1).max(80) });
const teamMemberSchema = z.object({ email: z.string().trim().email().max(254) });
const workflowTeamSchema = z.object({ teamId: z.string().min(1).nullable() });

function sendError(res: Response, status: number, message: string): void {
  res.status(status).json({ error: message });
}

function getRouteId(req: AuthRequest, res: Response): string | null {
  return getRouteParam(req, "id", res);
}

function getRouteParam(req: AuthRequest, key: string, res: Response): string | null {
  const id = req.params[key];
  if (typeof id !== "string") {
    sendError(res, 400, "A valid resource ID is required.");
    return null;
  }
  return id;
}

async function teamResponse(team: NonNullable<Awaited<ReturnType<typeof getTeamForUser>>>) {
  return {
    _id: team._id,
    name: team.name,
    ownerUserId: team.ownerUserId,
    members: await Promise.all(team.members.map(async (member) => {
      const user = await findUserById(member.userId);
      return {
        userId: member.userId,
        role: member.role,
        name: user?.name ?? "Unknown user",
        email: user?.email ?? ""
      };
    })),
    createdAt: team.createdAt,
    updatedAt: team.updatedAt
  };
}

function validateDefinition(value: unknown, res: Response) {
  const parsed = workflowDefinitionSchema.safeParse(value);
  if (!parsed.success) {
    sendError(res, 400, parsed.error.issues.map((issue) => issue.message).join(" "));
    return null;
  }
  const graphError = validateGraph(parsed.data.nodes, parsed.data.connections);
  if (graphError) {
    sendError(res, 400, graphError);
    return null;
  }
  return parsed.data;
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

async function gmailActivationBaseline(
  userId: string,
  definition: ReturnType<typeof workflowDefinitionSchema.parse>,
  res: Response
): Promise<string | null | undefined> {
  const gmailTriggers = definition.nodes.filter((node) => node.type === "trigger.gmail.new");
  if (definition.status !== "active" || !gmailTriggers.length) return undefined;
  const integration = await getIntegration(userId, "google");
  if (integration?.connectionStatus !== "connected") {
    sendError(res, 400, "Connect Google before activating a Gmail-triggered workflow.");
    return null;
  }
  try {
    return await getGmailHistoryId(userId);
  } catch (error) {
    console.error("Could not initialize Gmail workflow trigger:", error instanceof Error ? error.message : "Unknown Google API error.");
    sendError(res, 502, "Could not initialize the Gmail trigger. Reconnect Google to grant Gmail read access, then try again.");
    return null;
  }
}

async function saveGmailBaselines(
  userId: string,
  workflowId: string,
  definition: ReturnType<typeof workflowDefinitionSchema.parse>,
  historyId: string | undefined
): Promise<void> {
  if (!historyId) return;
  await Promise.all(definition.nodes
    .filter((node) => node.type === "trigger.gmail.new")
    .map((node) => saveGmailTriggerCursor({ userId, workflowId, nodeId: node.id, historyId })));
}

async function saveScheduleBaselines(
  userId: string,
  workflowId: string,
  definition: ReturnType<typeof workflowDefinitionSchema.parse>
): Promise<void> {
  const now = Date.now();
  await Promise.all(definition.nodes
    .filter((node) => node.type === "trigger.schedule")
    .map((node) => {
      const intervalMinutes = typeof node.config.intervalMinutes === "number" ? node.config.intervalMinutes : 60;
      return saveScheduleTriggerCursor({
        userId,
        workflowId,
        nodeId: node.id,
        nextRunAt: new Date(now + intervalMinutes * 60_000)
      });
    }));
}

authRouter.post("/register", async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Provide a name, valid email, and password of at least 8 characters.");
  const email = parsed.data.email.toLowerCase();
  if (await findUserByEmail(email)) return sendError(res, 409, "An account with that email already exists.");
  try {
    const user = await createUser({
      name: parsed.data.name,
      email,
      passwordHash: await bcrypt.hash(parsed.data.password, 12)
    });
    res.status(201).json({
      token: createToken(user._id),
      user: { id: user._id, name: user.name, email: user.email }
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) return sendError(res, 409, "An account with that email already exists.");
    throw error;
  }
});

authRouter.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Provide a valid email and password.");
  const user = await findUserByEmail(parsed.data.email.toLowerCase());
  if (!user || !(await bcrypt.compare(parsed.data.password, user.passwordHash))) {
    return sendError(res, 401, "Email or password is incorrect.");
  }
  res.json({ token: createToken(user._id), user: { id: user._id, name: user.name, email: user.email } });
});

authRouter.get("/me", requireAuth, async (req: AuthRequest, res) => {
  const user = req.userId ? await findUserById(req.userId) : undefined;
  if (!user) return sendError(res, 404, "Account was not found.");
  res.json({ id: user._id, name: user.name, email: user.email });
});

const aiLimit = rateLimit({
  windowMs: 60_000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "AI generation rate limit reached. Try again in a minute." }
});

apiRouter.post("/ai/generate-workflow", requireAuth, aiLimit, async (req, res) => {
  const parsed = generationPromptSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Enter an automation request between 10 and 4000 characters.");
  try {
    res.json(await generateWorkflow(parsed.data.prompt));
  } catch (error) {
    res.status(502).json({ error: error instanceof Error ? error.message : "Workflow generation failed." });
  }
});

workflowsRouter.get("/", requireAuth, async (req: AuthRequest, res) => {
  const workflows = await listWorkflows(req.userId!);
  res.json(workflows);
});

workflowsRouter.post("/", requireAuth, async (req: AuthRequest, res) => {
  const definition = validateDefinition(req.body, res);
  if (!definition) return;
  const historyId = await gmailActivationBaseline(req.userId!, definition, res);
  if (historyId === null) return;
  const workflow = await createWorkflow(req.userId!, definition);
  await saveGmailBaselines(req.userId!, workflow._id, definition, historyId);
  if (definition.status === "active") await saveScheduleBaselines(req.userId!, workflow._id, definition);
  res.status(201).json(workflow);
});

workflowsRouter.get("/:id", requireAuth, async (req: AuthRequest, res) => {
  const id = getRouteId(req, res);
  if (!id) return;
  const workflow = await getWorkflow(id, req.userId!);
  if (!workflow) return sendError(res, 404, "Workflow was not found.");
  res.json(workflow);
});

workflowsRouter.put("/:id", requireAuth, async (req: AuthRequest, res) => {
  const id = getRouteId(req, res);
  if (!id) return;
  const definition = validateDefinition(req.body, res);
  if (!definition) return;
  const previous = await getWorkflow(id, req.userId!);
  if (!previous) return sendError(res, 404, "Workflow was not found.");
  const previousGmailTriggerIds = previous.nodes
    .filter((node) => node.type === "trigger.gmail.new")
    .map((node) => node.id)
    .sort();
  const nextGmailTriggerIds = definition.nodes
    .filter((node) => node.type === "trigger.gmail.new")
    .map((node) => node.id)
    .sort();
  const previousScheduleTriggerIds = previous.nodes
    .filter((node) => node.type === "trigger.schedule")
    .map((node) => node.id)
    .sort();
  const nextScheduleTriggerIds = definition.nodes
    .filter((node) => node.type === "trigger.schedule")
    .map((node) => node.id)
    .sort();
  const needsGmailBaseline = definition.status === "active"
    && (previous.status !== "active" || previousGmailTriggerIds.join(",") !== nextGmailTriggerIds.join(","));
  const needsScheduleBaseline = definition.status === "active"
    && (previous.status !== "active" || previousScheduleTriggerIds.join(",") !== nextScheduleTriggerIds.join(","));
  const baselineDefinition = needsGmailBaseline ? definition : { ...definition, status: "draft" as const };
  const historyId = await gmailActivationBaseline(req.userId!, baselineDefinition, res);
  if (historyId === null) return;
  if (needsScheduleBaseline) await saveScheduleBaselines(req.userId!, id, definition);
  const workflow = await updateWorkflow(id, req.userId!, definition);
  if (!workflow) return sendError(res, 404, "Workflow was not found.");
  await saveGmailBaselines(req.userId!, workflow._id, definition, historyId);
  res.json(workflow);
});

workflowsRouter.delete("/:id", requireAuth, async (req: AuthRequest, res) => {
  const id = getRouteId(req, res);
  if (!id) return;
  if (!(await deleteWorkflow(id, req.userId!))) return sendError(res, 404, "Workflow was not found.");
  res.status(204).end();
});

workflowsRouter.put("/:id/team", requireAuth, async (req: AuthRequest, res) => {
  const id = getRouteId(req, res);
  if (!id) return;
  const parsed = workflowTeamSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Provide a valid team ID or null to stop sharing.");
  if (!(await getOwnedWorkflow(id, req.userId!))) return sendError(res, 404, "Workflow was not found.");
  if (parsed.data.teamId && !(await getTeamForUser(parsed.data.teamId, req.userId!))) {
    return sendError(res, 404, "Team was not found.");
  }
  const workflow = await setWorkflowTeam(id, req.userId!, parsed.data.teamId);
  if (!workflow) return sendError(res, 404, "Workflow was not found.");
  res.json(workflow);
});

workflowsRouter.post("/:id/execute", requireAuth, async (req: AuthRequest, res) => {
  const id = getRouteId(req, res);
  if (!id) return;
  const input = executeSchema.safeParse(req.body ?? {});
  if (!input.success) return sendError(res, 400, "Execution input must be a string of 20000 characters or fewer.");
  const workflow = await getWorkflow(id, req.userId!);
  if (!workflow) return sendError(res, 404, "Workflow was not found.");
  const definition = validateDefinition({
    name: workflow.name,
    description: workflow.description,
    nodes: workflow.nodes,
    connections: workflow.connections,
    status: workflow.status
  }, res);
  if (!definition) return;
  const execution = await createExecution({
    userId: req.userId!,
    workflowId: workflow._id,
    workflowName: workflow.name,
    status: "queued",
    input: input.data.input,
    tasks: definition.nodes.map((node) => ({
      nodeId: node.id,
      taskName: node.label,
      taskType: node.type,
      status: "pending"
    }))
  });
  await executionQueue.add("execute-workflow", {
    executionId: execution._id,
    workflowId: workflow._id,
    userId: req.userId!,
    input: execution.input
  }, { attempts: 3, backoff: { delay: 1500 } });
  res.status(202).json(execution);
});

executionRouter.get("/", requireAuth, async (req: AuthRequest, res) => {
  const executions = await listExecutions(req.userId!);
  res.json(executions);
});

executionRouter.get("/:id", requireAuth, async (req: AuthRequest, res) => {
  const id = getRouteId(req, res);
  if (!id) return;
  const execution = await getExecution(id, req.userId!);
  if (!execution) return sendError(res, 404, "Execution was not found.");
  res.json(execution);
});

executionRouter.post("/:id/retry", requireAuth, async (req: AuthRequest, res) => {
  const id = getRouteId(req, res);
  if (!id) return;
  const previous = await getExecution(id, req.userId!);
  if (previous?.status !== "failed") return sendError(res, 404, "Failed execution was not found.");
  const workflow = await getWorkflow(previous.workflowId, req.userId!);
  if (!workflow) return sendError(res, 404, "Workflow was not found.");
  const retry = await createExecution({
    userId: req.userId!,
    workflowId: workflow._id,
    workflowName: workflow.name,
    status: "queued",
    input: previous.input ?? "",
    tasks: workflow.nodes.map((node) => ({
      nodeId: node.id,
      taskName: node.label,
      taskType: node.type,
      status: "pending"
    }))
  });
  await executionQueue.add("execute-workflow", {
    executionId: retry._id,
    workflowId: workflow._id,
    userId: req.userId!,
    input: retry.input
  }, { attempts: 3, backoff: { delay: 1500 } });
  res.status(202).json(retry);
});

integrationsRouter.get("/", requireAuth, async (req: AuthRequest, res) => {
  const serviceNames = ["google", "slack", "discord"] as const;
  const integrations = await Promise.all(serviceNames.map(async (serviceName) => {
    const integration = await getIntegration(req.userId!, serviceName);
    return { serviceName, connectionStatus: integration?.connectionStatus ?? "disconnected" };
  }));
  res.json(integrations);
});

integrationsRouter.get("/google/connect", requireAuth, async (req: AuthRequest, res) => {
  res.json({ url: googleAuthorizationUrl(req.userId!) });
});

integrationsRouter.get("/google/callback", async (req, res) => {
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  if (!code || !state) return res.status(400).send("Google authorization did not return a code and state.");
  try {
    await completeGoogleAuthorization(code, state);
    res.redirect(`${process.env.WEB_ORIGIN ?? "http://localhost:3000"}/?integration=connected`);
  } catch (error) {
    console.error("Google OAuth callback failed:", error);
    res.redirect(`${process.env.WEB_ORIGIN ?? "http://localhost:3000"}/?integration=error`);
  }
});

integrationsRouter.delete("/google", requireAuth, async (req: AuthRequest, res) => {
  await deleteIntegration(req.userId!, "google");
  res.status(204).end();
});

function addWebhookIntegrationRoutes(serviceName: WebhookService): void {
  integrationsRouter.put(`/${serviceName}`, requireAuth, async (req: AuthRequest, res) => {
    const parsed = webhookSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, 400, `Provide a valid HTTPS ${serviceName} webhook URL.`);
    }
    if (!isAllowedWebhookUrl(serviceName, parsed.data.webhookUrl)) {
      return sendError(res, 400, `Provide a valid HTTPS ${serviceName} webhook URL.`);
    }
    await saveWebhookIntegration(req.userId!, serviceName, parsed.data.webhookUrl);
    res.status(204).end();
  });
  integrationsRouter.delete(`/${serviceName}`, requireAuth, async (req: AuthRequest, res) => {
    await deleteIntegration(req.userId!, serviceName);
    res.status(204).end();
  });
}

addWebhookIntegrationRoutes("slack");
addWebhookIntegrationRoutes("discord");

teamsRouter.get("/", requireAuth, async (req: AuthRequest, res) => {
  const teams = await listTeamsForUser(req.userId!);
  res.json(await Promise.all(teams.map(teamResponse)));
});

teamsRouter.post("/", requireAuth, async (req: AuthRequest, res) => {
  const parsed = teamSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Provide a team name between 1 and 80 characters.");
  res.status(201).json(await teamResponse(await createTeam(req.userId!, parsed.data.name)));
});

teamsRouter.post("/:id/members", requireAuth, async (req: AuthRequest, res) => {
  const id = getRouteId(req, res);
  if (!id) return;
  const parsed = teamMemberSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Provide a valid email address.");
  const team = await getTeamForUser(id, req.userId!);
  if (!team) return sendError(res, 404, "Team was not found.");
  if (team.ownerUserId !== req.userId) return sendError(res, 403, "Only the team owner can add members.");
  const member = await findUserByEmail(parsed.data.email.toLowerCase());
  if (!member) return sendError(res, 404, "That account must register before it can join a team.");
  if (team.members.some((item) => item.userId === member._id)) return sendError(res, 409, "That account is already a team member.");
  if (!(await addTeamMember(id, member._id))) return sendError(res, 409, "Could not add that account to the team.");
  const updated = await getTeamForUser(id, req.userId!);
  if (!updated) return sendError(res, 404, "Team was not found.");
  res.status(201).json(await teamResponse(updated));
});

teamsRouter.delete("/:id/members/:memberId", requireAuth, async (req: AuthRequest, res) => {
  const id = getRouteId(req, res);
  const memberId = getRouteParam(req, "memberId", res);
  if (!id || !memberId) return;
  const team = await getTeamForUser(id, req.userId!);
  if (!team) return sendError(res, 404, "Team was not found.");
  if (team.ownerUserId !== req.userId) return sendError(res, 403, "Only the team owner can remove members.");
  if (memberId === team.ownerUserId) return sendError(res, 400, "The team owner cannot be removed.");
  if (!(await removeTeamMember(id, memberId))) return sendError(res, 404, "Team member was not found.");
  res.status(204).end();
});

teamsRouter.delete("/:id", requireAuth, async (req: AuthRequest, res) => {
  const id = getRouteId(req, res);
  if (!id) return;
  if (!(await deleteTeam(id, req.userId!))) return sendError(res, 404, "Team was not found or you are not its owner.");
  res.status(204).end();
});

apiRouter.use("/auth", authRouter);
apiRouter.use("/workflows", workflowsRouter);
apiRouter.use("/executions", executionRouter);
apiRouter.use("/integrations", integrationsRouter);
apiRouter.use("/teams", teamsRouter);
