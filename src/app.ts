import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { env } from "./config/env.js";
import { csrfProtection } from "./middleware/csrf.js";
import { errorHandler, notFoundHandler } from "./middleware/error.js";
import { adminRouter } from "./routes/admin.routes.js";
import { aiRouter } from "./routes/ai.routes.js";
import { analyticsRouter } from "./routes/analytics.routes.js";
import { appointmentsRouter } from "./routes/appointments.routes.js";
import { authRouter } from "./routes/auth.routes.js";
import { clinicsRouter } from "./routes/clinics.routes.js";
import { contactRouter } from "./routes/contact.routes.js";
import { departmentsRouter } from "./routes/departments.routes.js";
import { doctorsRouter } from "./routes/doctors.routes.js";
import { healthRouter } from "./routes/health.routes.js";
import { operatorRouter } from "./routes/operator.routes.js";
import { paymentsRouter } from "./routes/payments.routes.js";
import { slotsRouter } from "./routes/slots.routes.js";
import { statsRouter } from "./routes/stats.routes.js";
import { uploadsRouter } from "./routes/uploads.routes.js";
import { usersRouter } from "./routes/users.routes.js";

export function createApp() {
  const app = express();

  // Behind Render / Vercel proxy: trust the first proxy for client IPs.
  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginResourcePolicy: { policy: "same-site" },
      referrerPolicy: { policy: "no-referrer" },
    })
  );

  app.use(
    cors({
      origin(origin, callback) {
        // Requests without an Origin header (curl, server-to-server) are allowed.
        if (!origin || env.clientOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error("Origin not allowed"));
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: true, limit: "1mb" }));
  app.use(cookieParser());

  // API responses should never be cached by browsers or shared proxies.
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    // Health checks are polled frequently and must never be throttled. The
    // limiter is also skipped in automated tests, which send many requests
    // from the same IP in a few seconds.
    skip: (req) => env.NODE_ENV === "test" || req.path === "/health",
    message: {
      success: false,
      message: "Too many requests. Please try again later.",
      code: "RATE_LIMITED",
    },
  });
  app.use("/api", apiLimiter);

  // Origin check + double-submit CSRF token for state-changing requests.
  app.use("/api", csrfProtection);

  app.use("/api/health", healthRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/users", usersRouter);
  app.use("/api/uploads", uploadsRouter);
  app.use("/api/departments", departmentsRouter);
  app.use("/api/clinics", clinicsRouter);
  app.use("/api/doctors", doctorsRouter);
  app.use("/api/slots", slotsRouter);
  app.use("/api/appointments", appointmentsRouter);
  app.use("/api/analytics", analyticsRouter);
  app.use("/api/operator", operatorRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/payments", paymentsRouter);
  app.use("/api/stats", statsRouter);
  app.use("/api/ai", aiRouter);
  app.use("/api/contact", contactRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
