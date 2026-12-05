import crypto from "node:crypto";
import { google, type gmail_v1 } from "googleapis";
import jwt from "jsonwebtoken";
import { config } from "./config.js";
import { getIntegration, saveIntegration } from "./models.js";

const encryptionKey = Buffer.from(config.TOKEN_ENCRYPTION_KEY, "hex");
const googleScopes = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/spreadsheets"
];

function oauthClient() {
  if (!config.GOOGLE_CLIENT_ID || !config.GOOGLE_CLIENT_SECRET) {
    throw new Error("Google integration is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.");
  }
  return new google.auth.OAuth2(config.GOOGLE_CLIENT_ID, config.GOOGLE_CLIENT_SECRET, config.GOOGLE_REDIRECT_URI);
}

function encrypt(value: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `${iv.toString("hex")}.${cipher.getAuthTag().toString("hex")}.${encrypted.toString("hex")}`;
}

function decrypt(value: string): string {
  const [ivHex, tagHex, dataHex] = value.split(".");
  if (!ivHex || !tagHex || !dataHex) throw new Error("Stored Google credentials are invalid.");
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey, Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]).toString("utf8");
}

export function googleAuthorizationUrl(userId: string): string {
  return oauthClient().generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: googleScopes,
    state: jwt.sign({ sub: userId }, config.JWT_SECRET, { expiresIn: "10m" })
  });
}

export async function completeGoogleAuthorization(code: string, state: string): Promise<string> {
  const payload = jwt.verify(state, config.JWT_SECRET);
  if (typeof payload === "string" || typeof payload.sub !== "string") throw new Error("Invalid Google OAuth state.");
  const client = oauthClient();
  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token && !tokens.access_token) throw new Error("Google did not return credentials; reconnect and grant access.");
  const existing = await getIntegration(payload.sub, "google");
  const previous = existing ? JSON.parse(decrypt(existing.credentialsEncrypted)) as Record<string, unknown> : {};
  const credentials = { ...previous, ...tokens };
  await saveIntegration({
    userId: payload.sub,
    serviceName: "google",
    connectionStatus: "connected",
    credentialsEncrypted: encrypt(JSON.stringify(credentials))
  });
  return payload.sub;
}

export async function getGoogleClient(userId: string): Promise<ReturnType<typeof oauthClient>> {
  const integration = await getIntegration(userId, "google");
  if (integration?.connectionStatus !== "connected") {
    throw new Error("Connect Google in Integrations before running this step.");
  }
  const client = oauthClient();
  client.setCredentials(JSON.parse(decrypt(integration.credentialsEncrypted)));
  return client;
}

export async function sendGmail(userId: string, to: string, subject: string, body: string): Promise<string> {
  const auth = await getGoogleClient(userId);
  const gmail = google.gmail({ version: "v1", auth });
  const mime = [
    `To: ${to}`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "",
    body
  ].join("\r\n");
  const raw = Buffer.from(mime).toString("base64url");
  const result = await gmail.users.messages.send({ userId: "me", requestBody: { raw } });
  return result.data.id ?? "sent";
}

export interface GmailMessageEvent {
  id: string;
  threadId: string;
  from: string;
  to: string;
  subject: string;
  date: string;
  snippet: string;
  body: string;
}

function decodeMessagePart(part: gmail_v1.Schema$MessagePart | undefined): string {
  if (!part) return "";
  if (part.mimeType === "text/plain" && part.body?.data) {
    return Buffer.from(part.body.data, "base64url").toString("utf8");
  }
  for (const child of part.parts ?? []) {
    const text = decodeMessagePart(child);
    if (text) return text;
  }
  return "";
}

export function formatGmailMessage(message: gmail_v1.Schema$Message): GmailMessageEvent | undefined {
  if (!message.id) return undefined;
  const headers = message.payload?.headers ?? [];
  const header = (name: string) => headers.find((item) => item.name?.toLowerCase() === name)?.value ?? "";
  return {
    id: message.id,
    threadId: message.threadId ?? message.id,
    from: header("from"),
    to: header("to"),
    subject: header("subject"),
    date: header("date"),
    snippet: message.snippet ?? "",
    body: decodeMessagePart(message.payload) || message.snippet || ""
  };
}

export async function getGmailHistoryId(userId: string): Promise<string> {
  const auth = await getGoogleClient(userId);
  const profile = await google.gmail({ version: "v1", auth }).users.getProfile({ userId: "me" });
  if (!profile.data.historyId) throw new Error("Gmail did not return a mailbox history cursor.");
  return profile.data.historyId;
}

export async function getNewGmailMessages(
  userId: string,
  startHistoryId: string,
  searchQuery: string
): Promise<{ historyId: string; messages: GmailMessageEvent[] }> {
  const auth = await getGoogleClient(userId);
  const gmail = google.gmail({ version: "v1", auth });
  const messageIds = new Set<string>();
  let historyPageToken: string | undefined;
  let historyId: string | undefined;

  do {
    const response = await gmail.users.history.list({
      userId: "me",
      startHistoryId,
      historyTypes: ["messageAdded"],
      maxResults: 500,
      pageToken: historyPageToken
    });
    historyId = response.data.historyId ?? historyId;
    for (const record of response.data.history ?? []) {
      for (const change of record.messagesAdded ?? []) {
        if (change.message?.id) messageIds.add(change.message.id);
      }
    }
    historyPageToken = response.data.nextPageToken ?? undefined;
  } while (historyPageToken);

  if (!historyId) historyId = await getGmailHistoryId(userId);
  if (!messageIds.size) return { historyId, messages: [] };

  const matchingIds = new Set<string>();
  let pageToken: string | undefined;
  let pages = 0;
  do {
    const response = await gmail.users.messages.list({
      userId: "me",
      q: searchQuery,
      maxResults: 100,
      pageToken
    });
    for (const message of response.data.messages ?? []) {
      if (message.id && messageIds.has(message.id)) matchingIds.add(message.id);
    }
    pageToken = response.data.nextPageToken ?? undefined;
    pages += 1;
  } while (pageToken && pages < 10 && matchingIds.size < messageIds.size);

  const messages: GmailMessageEvent[] = [];
  for (const id of matchingIds) {
    const response = await gmail.users.messages.get({ userId: "me", id, format: "full" });
    const message = formatGmailMessage(response.data);
    if (message) messages.push(message);
  }
  return { historyId, messages };
}

export async function appendSheet(userId: string, spreadsheetId: string, range: string, values: string[]): Promise<number | null> {
  const auth = await getGoogleClient(userId);
  const sheets = google.sheets({ version: "v4", auth });
  const result = await sheets.spreadsheets.values.append({
    spreadsheetId,
    range,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: [values] }
  });
  return result.data.updates?.updatedRows ?? null;
}

export type WebhookService = "slack" | "discord";

export function isAllowedWebhookUrl(serviceName: WebhookService, value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return false;
    if (serviceName === "slack") {
      return url.hostname === "hooks.slack.com" && /^\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/.test(url.pathname);
    }
    return (url.hostname === "discord.com" || url.hostname === "discordapp.com")
      && /^\/api\/webhooks\/\d+\/[A-Za-z0-9._-]+$/.test(url.pathname);
  } catch {
    return false;
  }
}

export async function saveWebhookIntegration(
  userId: string,
  serviceName: WebhookService,
  webhookUrl: string
): Promise<void> {
  if (!isAllowedWebhookUrl(serviceName, webhookUrl)) {
    throw new Error(`Provide a valid HTTPS ${serviceName} webhook URL.`);
  }
  await saveIntegration({
    userId,
    serviceName,
    connectionStatus: "connected",
    credentialsEncrypted: encrypt(JSON.stringify({ webhookUrl }))
  });
}

async function postWebhook(
  userId: string,
  serviceName: WebhookService,
  message: string
): Promise<string> {
  const maximumLength = serviceName === "discord" ? 2_000 : 4_000;
  if (!message.trim() || message.length > maximumLength) {
    throw new Error(`${serviceName} messages must contain 1 to ${maximumLength} characters.`);
  }
  const integration = await getIntegration(userId, serviceName);
  if (integration?.connectionStatus !== "connected") {
    throw new Error(`Connect ${serviceName} in Integrations before running this step.`);
  }
  const stored = JSON.parse(decrypt(integration.credentialsEncrypted)) as { webhookUrl?: unknown };
  if (typeof stored.webhookUrl !== "string" || !isAllowedWebhookUrl(serviceName, stored.webhookUrl)) {
    throw new Error(`Stored ${serviceName} webhook configuration is invalid.`);
  }
  const response = await fetch(stored.webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(serviceName === "slack" ? { text: message } : { content: message }),
    redirect: "error",
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new Error(`${serviceName} webhook returned HTTP ${response.status}.`);
  return `${serviceName === "slack" ? "Slack" : "Discord"} message sent.`;
}

export function sendSlackMessage(userId: string, message: string): Promise<string> {
  return postWebhook(userId, "slack", message);
}

export function sendDiscordMessage(userId: string, message: string): Promise<string> {
  return postWebhook(userId, "discord", message);
}
