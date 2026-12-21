import { createApp } from "./app.js";
import { connectDB, disconnectDB } from "./config/db.js";
import { env } from "./config/env.js";

const app = createApp();

const server = app.listen(env.PORT, "0.0.0.0", () => {
  console.log(`CareSync API listening on port ${env.PORT} (${env.NODE_ENV})`);
});

// Start listening even if the database is not reachable yet, so that
// health checks work and the platform can diagnose the issue.
void connectDB();

async function shutdown(signal: string) {
  console.log(`${signal} received, shutting down...`);
  server.close(() => {
    void disconnectDB().finally(() => process.exit(0));
  });
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
