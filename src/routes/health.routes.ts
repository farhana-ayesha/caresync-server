import { Router } from "express";
import { isDatabaseConnected } from "../config/db.js";
import { sendSuccess } from "../lib/api-response.js";

export const healthRouter = Router();

healthRouter.get("/", (_req, res) => {
  sendSuccess(res, {
    message: "CareSync API is healthy",
    data: {
      status: "ok",
      uptime: Math.round(process.uptime()),
      db: isDatabaseConnected() ? "connected" : "disconnected",
      timestamp: new Date().toISOString(),
    },
  });
});
