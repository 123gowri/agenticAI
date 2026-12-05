import { app } from "./app.js";
import { config } from "./config.js";
import { connectDatabase, disconnectDatabase } from "./database.js";
import { startGmailTriggerPolling, stopGmailTriggerPolling } from "./gmailTriggers.js";
import { startSchedulePolling, stopSchedulePolling } from "./scheduleTriggers.js";

async function main() {
  await connectDatabase();
  console.log("Connected to MongoDB.");
  startGmailTriggerPolling();
  startSchedulePolling();
  const server = app.listen(config.API_PORT, "0.0.0.0", () => {
    console.log(`AgentFlow API listening on http://localhost:${config.API_PORT}`);
  });
  const shutdown = () => {
    stopGmailTriggerPolling();
    stopSchedulePolling();
    server.close(async (error) => {
      if (error) {
        console.error("API server shutdown failed:", error.message);
        process.exitCode = 1;
      }
      try {
        await disconnectDatabase();
      } catch (disconnectError) {
        console.error(
          "MongoDB disconnect failed:",
          disconnectError instanceof Error ? disconnectError.message : "Unknown disconnect error."
        );
        process.exitCode = 1;
      }
    });
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown startup error.";
  const safeMessage = message.replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, "[redacted MongoDB URI]");
  console.error("API startup failed:", safeMessage);
  process.exitCode = 1;
});
