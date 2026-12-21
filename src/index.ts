import { createApp } from "./app.js";
import { connectDB, disconnectDB } from "./config/db.js";
import { env } from "./config/env.js";
import { expireStaleAppointments } from "./services/appointment.service.js";

const app = createApp();

const server = app.listen(env.PORT, "0.0.0.0", () => {
  console.log(`CareSync API listening on port ${env.PORT} (${env.NODE_ENV})`);
});

// Start listening even if the database is not reachable yet, so that
// health checks work and the platform can diagnose the issue.
void connectDB();

// Unpaid appointments release their held slot once the payment window ends.
// The same cleanup also runs lazily before slot and appointment reads.
const expiryTimer = setInterval(() => {
  void expireStaleAppointments().catch((error) => {
    console.error("Failed to expire stale appointment holds:", error);
  });
}, 60_000);
expiryTimer.unref();

async function shutdown(signal: string) {
  console.log(`${signal} received, shutting down...`);
  clearInterval(expiryTimer);
  server.close(() => {
    void disconnectDB().finally(() => process.exit(0));
  });
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
