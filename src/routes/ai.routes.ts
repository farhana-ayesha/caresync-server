import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { env } from "../config/env.js";
import { sendSuccess } from "../lib/api-response.js";
import {
  AI_DISCLAIMER,
  askHealthAssistant,
  isAiAssistantConfigured,
} from "../services/ai.service.js";

export const aiRouter = Router();

// The assistant is public, so it gets its own tighter limit to protect the
// Gemini quota in addition to the global /api limiter.
const aiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: () => env.NODE_ENV === "test",
  message: {
    success: false,
    message:
      "You have sent a lot of messages to the AI assistant. Please wait a few minutes and try again.",
    code: "AI_RATE_LIMITED",
  },
});

const chatSchema = z
  .object({
    messages: z
      .array(
        z.object({
          role: z.enum(["user", "assistant"], {
            error: "Role must be user or assistant",
          }),
          content: z
            .string({ error: "Message content is required" })
            .trim()
            .min(1, "Message cannot be empty")
            .max(2000, "Each message must be at most 2000 characters"),
        }),
        { error: "Messages are required" }
      )
      .min(1, "Send a message to start the conversation")
      .max(12, "This conversation is too long. Start a new chat to continue."),
  })
  .superRefine((data, ctx) => {
    const last = data.messages[data.messages.length - 1];
    if (last && last.role !== "user") {
      ctx.addIssue({
        code: "custom",
        path: ["messages"],
        message: "The last message must be from the patient",
      });
    }
    const totalLength = data.messages.reduce(
      (sum, message) => sum + message.content.length,
      0
    );
    if (totalLength > 8000) {
      ctx.addIssue({
        code: "custom",
        path: ["messages"],
        message: "This conversation is too long. Start a new chat to continue.",
      });
    }
  });

// GET /api/ai/status — lets the client show configuration and disclaimer info.
aiRouter.get("/status", (_req, res) => {
  return sendSuccess(res, {
    message: "AI assistant status fetched",
    data: { enabled: isAiAssistantConfigured(), disclaimer: AI_DISCLAIMER },
  });
});

// POST /api/ai/chat — triage guidance grounded in real CareSync departments
// and approved, non-suspended specialists.
aiRouter.post("/chat", aiLimiter, async (req, res) => {
  const input = chatSchema.parse(req.body);
  const result = await askHealthAssistant(input.messages);

  return sendSuccess(res, {
    message: "Assistant reply generated",
    data: result,
  });
});
