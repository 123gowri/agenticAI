import { randomUUID } from "node:crypto";
import { model, models, Schema, type Model } from "mongoose";
import type { WorkflowDefinition, WorkflowEdge, WorkflowNode } from "./workflow.js";

type Timestamped = {
  _id: string;
  createdAt: Date;
  updatedAt: Date;
};

export interface UserRecord extends Timestamped {
  name: string;
  email: string;
  passwordHash: string;
}

export interface TeamMemberRecord {
  userId: string;
  role: "owner" | "member";
}

export interface TeamRecord extends Timestamped {
  name: string;
  ownerUserId: string;
  members: TeamMemberRecord[];
}

export interface WorkflowRecord extends Timestamped {
  userId: string;
  teamId?: string;
  name: string;
  description: string;
  nodes: WorkflowNode[];
  connections: WorkflowEdge[];
  status: WorkflowDefinition["status"];
}

export type TaskStatus = "pending" | "running" | "completed" | "failed" | "skipped";
export type ExecutionStatus = "queued" | "running" | "completed" | "failed";

export interface TaskRecord {
  nodeId: string;
  taskName: string;
  taskType: string;
  status: TaskStatus;
  input?: unknown;
  output?: unknown;
  error?: string;
  startedAt?: Date;
  completedAt?: Date;
}

export interface ExecutionRecord extends Timestamped {
  userId: string;
  workflowId: string;
  workflowName: string;
  triggerEventId?: string;
  status: ExecutionStatus;
  startedAt?: Date;
  completedAt?: Date;
  duration?: number;
  error?: string;
  input: string;
  tasks: TaskRecord[];
}

export interface IntegrationRecord extends Timestamped {
  userId: string;
  serviceName: "google" | "slack" | "discord";
  connectionStatus: "connected" | "disconnected";
  credentialsEncrypted: string;
}

const timestamps = { timestamps: true, versionKey: false as const };
const userSchema = new Schema<UserRecord>({
  _id: String,
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  passwordHash: { type: String, required: true }
}, timestamps);

const teamMemberSchema = new Schema<TeamMemberRecord>({
  userId: { type: String, required: true },
  role: { type: String, required: true, enum: ["owner", "member"] }
}, { _id: false });
const teamSchema = new Schema<TeamRecord>({
  _id: String,
  name: { type: String, required: true },
  ownerUserId: { type: String, required: true, index: true },
  members: { type: [teamMemberSchema], required: true }
}, timestamps);
teamSchema.index({ "members.userId": 1 });

const workflowNodeSchema = new Schema<WorkflowNode>({
  id: { type: String, required: true },
  type: { type: String, required: true },
  label: { type: String, required: true },
  config: { type: Schema.Types.Mixed, default: {} }
}, { _id: false });

const workflowEdgeSchema = new Schema<WorkflowEdge>({
  id: { type: String, required: true },
  source: { type: String, required: true },
  target: { type: String, required: true },
  sourceHandle: { type: String, enum: ["true", "false"] }
}, { _id: false });

const workflowSchema = new Schema<WorkflowRecord>({
  _id: String,
  userId: { type: String, required: true, index: true },
  teamId: { type: String, index: true },
  name: { type: String, required: true },
  description: { type: String, required: true },
  nodes: { type: [workflowNodeSchema], required: true },
  connections: { type: [workflowEdgeSchema], required: true },
  status: { type: String, required: true, enum: ["draft", "active", "paused"] }
}, timestamps);

const taskSchema = new Schema<TaskRecord>({
  nodeId: { type: String, required: true },
  taskName: { type: String, required: true },
  taskType: { type: String, required: true },
  status: { type: String, required: true, enum: ["pending", "running", "completed", "failed", "skipped"] },
  input: Schema.Types.Mixed,
  output: Schema.Types.Mixed,
  error: String,
  startedAt: Date,
  completedAt: Date
}, { _id: false });

const executionSchema = new Schema<ExecutionRecord>({
  _id: String,
  userId: { type: String, required: true, index: true },
  workflowId: { type: String, required: true, index: true },
  workflowName: { type: String, required: true },
  triggerEventId: String,
  status: { type: String, required: true, enum: ["queued", "running", "completed", "failed"] },
  startedAt: Date,
  completedAt: Date,
  duration: Number,
  error: String,
  input: { type: String, required: true },
  tasks: { type: [taskSchema], required: true }
}, timestamps);

const integrationSchema = new Schema<IntegrationRecord>({
  _id: String,
  userId: { type: String, required: true },
  serviceName: { type: String, required: true, enum: ["google", "slack", "discord"] },
  connectionStatus: { type: String, required: true, enum: ["connected", "disconnected"] },
  credentialsEncrypted: { type: String, required: true }
}, timestamps);

integrationSchema.index({ userId: 1, serviceName: 1 }, { unique: true });
executionSchema.index(
  { userId: 1, workflowId: 1, triggerEventId: 1 },
  { unique: true, partialFilterExpression: { triggerEventId: { $type: "string" } } }
);

interface GmailTriggerCursor {
  userId: string;
  workflowId: string;
  nodeId: string;
  historyId: string;
}
interface ScheduleTriggerCursor {
  userId: string;
  workflowId: string;
  nodeId: string;
  nextRunAt: Date;
}

const gmailTriggerCursorSchema = new Schema<GmailTriggerCursor>({
  userId: { type: String, required: true },
  workflowId: { type: String, required: true },
  nodeId: { type: String, required: true },
  historyId: { type: String, required: true }
}, { versionKey: false });
gmailTriggerCursorSchema.index({ userId: 1, workflowId: 1, nodeId: 1 }, { unique: true });

const scheduleTriggerCursorSchema = new Schema<ScheduleTriggerCursor>({
  userId: { type: String, required: true },
  workflowId: { type: String, required: true },
  nodeId: { type: String, required: true },
  nextRunAt: { type: Date, required: true }
}, { versionKey: false });
scheduleTriggerCursorSchema.index({ userId: 1, workflowId: 1, nodeId: 1 }, { unique: true });

const User = (models.User as Model<UserRecord> | undefined) ?? model<UserRecord>("User", userSchema);
const Team = (models.Team as Model<TeamRecord> | undefined) ?? model<TeamRecord>("Team", teamSchema);
const Workflow = (models.Workflow as Model<WorkflowRecord> | undefined) ?? model<WorkflowRecord>("Workflow", workflowSchema);
const Execution = (models.Execution as Model<ExecutionRecord> | undefined) ?? model<ExecutionRecord>("Execution", executionSchema);
const Integration = (models.Integration as Model<IntegrationRecord> | undefined) ?? model<IntegrationRecord>("Integration", integrationSchema);
const GmailTriggerCursor = (models.GmailTriggerCursor as Model<GmailTriggerCursor> | undefined)
  ?? model<GmailTriggerCursor>("GmailTriggerCursor", gmailTriggerCursorSchema);
const ScheduleTriggerCursor = (models.ScheduleTriggerCursor as Model<ScheduleTriggerCursor> | undefined)
  ?? model<ScheduleTriggerCursor>("ScheduleTriggerCursor", scheduleTriggerCursorSchema);

export async function findUserByEmail(email: string): Promise<UserRecord | undefined> {
  return (await User.findOne({ email }).lean().exec()) ?? undefined;
}

export async function findUserById(id: string): Promise<UserRecord | undefined> {
  return (await User.findById(id).lean().exec()) ?? undefined;
}

export async function createUser(input: Pick<UserRecord, "name" | "email" | "passwordHash">): Promise<UserRecord> {
  const user = await User.create({ _id: randomUUID(), ...input });
  return user.toObject();
}

export async function listTeamsForUser(userId: string): Promise<TeamRecord[]> {
  return Team.find({ "members.userId": userId }).sort({ updatedAt: -1 }).lean().exec();
}

export async function getTeamForUser(id: string, userId: string): Promise<TeamRecord | undefined> {
  return (await Team.findOne({ _id: id, "members.userId": userId }).lean().exec()) ?? undefined;
}

export async function createTeam(ownerUserId: string, name: string): Promise<TeamRecord> {
  const team = await Team.create({
    _id: randomUUID(),
    name,
    ownerUserId,
    members: [{ userId: ownerUserId, role: "owner" }]
  });
  return team.toObject();
}

export async function addTeamMember(teamId: string, userId: string): Promise<boolean> {
  const result = await Team.updateOne(
    { _id: teamId, "members.userId": { $ne: userId } },
    { $push: { members: { userId, role: "member" } }, $set: { updatedAt: new Date() } }
  ).exec();
  return result.modifiedCount > 0;
}

export async function removeTeamMember(teamId: string, userId: string): Promise<boolean> {
  const result = await Team.updateOne(
    { _id: teamId, ownerUserId: { $ne: userId }, "members.userId": userId },
    { $pull: { members: { userId } }, $set: { updatedAt: new Date() } }
  ).exec();
  return result.modifiedCount > 0;
}

export async function deleteTeam(teamId: string, ownerUserId: string): Promise<boolean> {
  const result = await Team.deleteOne({ _id: teamId, ownerUserId }).exec();
  if (!result.deletedCount) return false;
  await Workflow.updateMany({ teamId }, { $unset: { teamId: 1 } }).exec();
  return true;
}

async function teamIdsForUser(userId: string): Promise<string[]> {
  return Team.find({ "members.userId": userId }).distinct("_id").exec();
}

export async function listWorkflows(userId: string): Promise<WorkflowRecord[]> {
  const teamIds = await teamIdsForUser(userId);
  return Workflow.find({ $or: [{ userId }, { teamId: { $in: teamIds } }] }).sort({ updatedAt: -1 }).lean().exec();
}

export async function getWorkflow(id: string, userId: string): Promise<WorkflowRecord | undefined> {
  const teamIds = await teamIdsForUser(userId);
  return (await Workflow.findOne({
    _id: id,
    $or: [{ userId }, { teamId: { $in: teamIds } }]
  }).lean().exec()) ?? undefined;
}

export async function getOwnedWorkflow(id: string, userId: string): Promise<WorkflowRecord | undefined> {
  return (await Workflow.findOne({ _id: id, userId }).lean().exec()) ?? undefined;
}

export async function setWorkflowTeam(
  id: string,
  userId: string,
  teamId: string | null
): Promise<WorkflowRecord | undefined> {
  const update = teamId ? { $set: { teamId } } : { $unset: { teamId: 1 } };
  return (await Workflow.findOneAndUpdate({ _id: id, userId }, update, { new: true }).lean().exec()) ?? undefined;
}

export async function createWorkflow(userId: string, input: WorkflowDefinition): Promise<WorkflowRecord> {
  const workflow = await Workflow.create({ _id: randomUUID(), ...input, userId });
  return workflow.toObject();
}

export async function updateWorkflow(
  id: string,
  userId: string,
  input: WorkflowDefinition
): Promise<WorkflowRecord | undefined> {
  const teamIds = await teamIdsForUser(userId);
  return (await Workflow.findOneAndUpdate(
    { _id: id, $or: [{ userId }, { teamId: { $in: teamIds } }] },
    { $set: input },
    { new: true, runValidators: true }
  ).lean().exec()) ?? undefined;
}

export async function deleteWorkflow(id: string, userId: string): Promise<boolean> {
  const teamIds = await teamIdsForUser(userId);
  const result = await Workflow.deleteOne({
    _id: id,
    $or: [{ userId }, { teamId: { $in: teamIds } }]
  }).exec();
  return result.deletedCount > 0;
}

export async function listExecutions(userId: string, limit = 100): Promise<ExecutionRecord[]> {
  return Execution.find({ userId }).sort({ createdAt: -1 }).limit(limit).lean().exec();
}

export async function getExecution(id: string, userId: string): Promise<ExecutionRecord | undefined> {
  return (await Execution.findOne({ _id: id, userId }).lean().exec()) ?? undefined;
}

export async function getExecutionForWorker(id: string): Promise<ExecutionRecord | undefined> {
  return (await Execution.findById(id).lean().exec()) ?? undefined;
}

export async function getExecutionByTriggerEvent(
  userId: string,
  workflowId: string,
  triggerEventId: string
): Promise<ExecutionRecord | undefined> {
  return (await Execution.findOne({ userId, workflowId, triggerEventId }).lean().exec()) ?? undefined;
}

export async function createExecution(
  input: Omit<ExecutionRecord, keyof Timestamped>
): Promise<ExecutionRecord> {
  const execution = await Execution.create({ _id: randomUUID(), ...input });
  return execution.toObject();
}

export async function listActiveGmailWorkflows(): Promise<WorkflowRecord[]> {
  return Workflow.find({ status: "active", "nodes.type": "trigger.gmail.new" }).lean().exec();
}

export async function listActiveScheduledWorkflows(): Promise<WorkflowRecord[]> {
  return Workflow.find({ status: "active", "nodes.type": "trigger.schedule" }).lean().exec();
}

export async function getScheduleTriggerCursor(
  userId: string,
  workflowId: string,
  nodeId: string
): Promise<ScheduleTriggerCursor | undefined> {
  return (await ScheduleTriggerCursor.findOne({ userId, workflowId, nodeId }).lean().exec()) ?? undefined;
}

export async function saveScheduleTriggerCursor(cursor: ScheduleTriggerCursor): Promise<void> {
  await ScheduleTriggerCursor.findOneAndUpdate(
    { userId: cursor.userId, workflowId: cursor.workflowId, nodeId: cursor.nodeId },
    { $set: { nextRunAt: cursor.nextRunAt } },
    { upsert: true, runValidators: true }
  ).exec();
}

export async function getGmailTriggerCursor(
  userId: string,
  workflowId: string,
  nodeId: string
): Promise<GmailTriggerCursor | undefined> {
  return (await GmailTriggerCursor.findOne({ userId, workflowId, nodeId }).lean().exec()) ?? undefined;
}

export async function saveGmailTriggerCursor(cursor: GmailTriggerCursor): Promise<void> {
  await GmailTriggerCursor.findOneAndUpdate(
    { userId: cursor.userId, workflowId: cursor.workflowId, nodeId: cursor.nodeId },
    { $set: { historyId: cursor.historyId } },
    { upsert: true, runValidators: true }
  ).exec();
}

export async function saveExecution(execution: ExecutionRecord): Promise<void> {
  const updatedAt = new Date();
  execution.updatedAt = updatedAt;
  const { _id, createdAt: _createdAt, ...fields } = execution;
  await Execution.updateOne({ _id }, { $set: fields }).exec();
}

export async function markExecutionFailed(id: string, error: string): Promise<void> {
  const execution = await Execution.findOne({ _id: id, status: { $ne: "completed" } }).lean().exec();
  if (!execution) return;
  const completedAt = new Date();
  await Execution.updateOne(
    { _id: id, status: { $ne: "completed" } },
    {
      $set: {
        status: "failed",
        error,
        completedAt,
        duration: execution.startedAt ? completedAt.getTime() - execution.startedAt.getTime() : 0,
        updatedAt: completedAt
      }
    }
  ).exec();
}

export async function getIntegration(
  userId: string,
  serviceName: IntegrationRecord["serviceName"]
): Promise<IntegrationRecord | undefined> {
  return (await Integration.findOne({ userId, serviceName }).lean().exec()) ?? undefined;
}

export async function saveIntegration(
  input: Omit<IntegrationRecord, keyof Timestamped>
): Promise<IntegrationRecord> {
  return Integration.findOneAndUpdate(
    { userId: input.userId, serviceName: input.serviceName },
    { $set: input, $setOnInsert: { _id: randomUUID() } },
    { new: true, upsert: true, runValidators: true }
  ).lean().orFail().exec();
}

export async function deleteIntegration(
  userId: string,
  serviceName: IntegrationRecord["serviceName"]
): Promise<void> {
  await Integration.deleteOne({ userId, serviceName }).exec();
}
