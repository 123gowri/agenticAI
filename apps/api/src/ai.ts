import { z } from "zod";
import { config } from "./config.js";
import { validateGraph, workflowDefinitionSchema } from "./workflow.js";

const generatedSchema = workflowDefinitionSchema.omit({ status: true });

async function callModel(messages: Array<{ role: string; content: string }>): Promise<string> {
  if (!config.OPENROUTER_API_KEY) {
    throw new Error("AI generation is not configured. Add OPENROUTER_API_KEY to the root .env file.");
  }
  const response = await fetch(`${config.OPENROUTER_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.OPENROUTER_API_KEY}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "http://localhost:3000",
      "X-Title": "AgentFlow AI"
    },
    body: JSON.stringify({
      model: config.OPENROUTER_MODEL,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages
    }),
    signal: AbortSignal.timeout(45_000)
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`AI provider returned ${response.status}: ${detail.slice(0, 300)}`);
  }
  const data = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error("AI provider returned an empty response.");
  return content;
}

export async function generateWorkflow(prompt: string) {
  const content = await callModel([
    {
      role: "system",
      content: [
        "You design safe, linear automation workflows. Return one JSON object with name, description, nodes, and connections.",
        "Allowed node types only: trigger.manual, trigger.gmail.new, trigger.schedule, logic.condition, ai.summarize, action.gmail.send, action.slack.send, action.discord.send, action.sheets.append.",
        "Use trigger.gmail.new for requests that should start when a new inbox email arrives; set config.searchQuery to a Gmail search query such as in:inbox. Otherwise use trigger.manual.",
        "Use trigger.schedule when the user requests a recurring schedule; set config.intervalMinutes to the requested interval in whole minutes, or 60 if unspecified.",
        "Use exactly one trigger node, then only steps necessary for the request.",
        "Node shape: {id,type,label,config}. Edge shape: {id,source,target}.",
        "ai.summarize config may contain instruction. action.gmail.send config may contain to, subject, body.",
        "action.slack.send and action.discord.send config may contain message. Do not generate webhook URLs; users configure those securely in Integrations.",
        "logic.condition config may contain operator (contains, equals, not_contains, is_empty, is_not_empty) and value. It must have exactly two outgoing edges, one with sourceHandle true and one with sourceHandle false.",
        "action.sheets.append config may contain spreadsheetId, range, values (array of strings).",
        "Never invent credentials, tokens, arbitrary code, URLs, or external tools. Missing user-specific values should be empty strings.",
        "Connect nodes in execution order and do not include a status field."
      ].join(" ")
    },
    { role: "user", content: prompt }
  ]);
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("AI provider did not return valid workflow JSON.");
  }
  const workflow = generatedSchema.parse(parsed);
  const graphError = validateGraph(workflow.nodes, workflow.connections);
  if (graphError) throw new Error(`AI generated an invalid workflow: ${graphError}`);
  return { ...workflow, status: "draft" as const };
}

export async function summarize(input: string, instruction: string): Promise<string> {
  const content = await callModel([
    { role: "system", content: `Summarize the supplied content faithfully. ${instruction}` },
    { role: "user", content: input }
  ]);
  try {
    const parsed: unknown = JSON.parse(content);
    if (typeof parsed === "object" && parsed !== null && "summary" in parsed && typeof parsed.summary === "string") {
      return parsed.summary;
    }
  } catch {
    return content;
  }
  return content;
}

export const generationPromptSchema = z.object({
  prompt: z.string().trim().min(10).max(4000)
});
