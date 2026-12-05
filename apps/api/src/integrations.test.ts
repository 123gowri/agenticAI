import test from "node:test";
import assert from "node:assert/strict";
import { formatGmailMessage, isAllowedWebhookUrl } from "./integrations.js";

test("formats a Gmail message using its plain-text body and headers", () => {
  const message = formatGmailMessage({
    id: "message-id",
    threadId: "thread-id",
    snippet: "preview",
    payload: {
      headers: [
        { name: "From", value: "sender@example.com" },
        { name: "Subject", value: "Project update" }
      ],
      mimeType: "multipart/alternative",
      parts: [
        { mimeType: "text/html", body: { data: Buffer.from("<p>ignored</p>").toString("base64url") } },
        { mimeType: "text/plain", body: { data: Buffer.from("Plain text body").toString("base64url") } }
      ]
    }
  });

  assert.deepEqual(message, {
    id: "message-id",
    threadId: "thread-id",
    from: "sender@example.com",
    to: "",
    subject: "Project update",
    date: "",
    snippet: "preview",
    body: "Plain text body"
  });
});

test("uses the Gmail snippet when a message has no plain-text body", () => {
  const message = formatGmailMessage({ id: "message-id", snippet: "Message preview" });
  assert.equal(message?.body, "Message preview");
});

test("only accepts HTTPS webhook URLs on the matching provider host", () => {
  assert.equal(isAllowedWebhookUrl("slack", "https://hooks.slack.com/services/T123/B123/token"), true);
  assert.equal(isAllowedWebhookUrl("discord", "https://discord.com/api/webhooks/123/token"), true);
  assert.equal(isAllowedWebhookUrl("slack", "http://hooks.slack.com/services/T123/B123/token"), false);
  assert.equal(isAllowedWebhookUrl("discord", "https://example.com/api/webhooks/123/token"), false);
});
