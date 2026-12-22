import "dotenv/config";
import { z } from "zod";

// Used only when JWT_SECRET is missing in development/test. Production refuses it.
const DEV_JWT_SECRET = "dev-only-insecure-jwt-secret-change-before-production";

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().int().positive().default(5000),
    MONGODB_URI: z
      .string()
      .min(1, "MONGODB_URI is required")
      .default("mongodb://127.0.0.1:27017/caresync"),
    CLIENT_URL: z.string().url().default("http://localhost:3000"),
    CLIENT_ORIGINS: z.string().default("http://localhost:3000"),

    // ---- Authentication ----
    JWT_SECRET: z
      .string()
      .optional()
      .transform((value) =>
        value && value.trim().length > 0 ? value.trim() : DEV_JWT_SECRET
      ),
    JWT_EXPIRES_IN: z.string().min(1).default("7d"),
    GOOGLE_CLIENT_ID: z.string().default(""),
    IMGBB_API_KEY: z.string().default(""),

    // ---- Appointments ----
    // How long a slot is held for a patient to finish payment.
    PAYMENT_HOLD_MINUTES: z.coerce.number().int().min(1).max(120).default(15),
    // Lifetime of the short schedule lock used while creating/editing slots.
    SLOT_LOCK_TTL_MS: z.coerce.number().int().min(1000).max(60_000).default(10_000),

    // ---- Payments: SSLCommerz ----
    // Sandbox credentials from https://developer.sslcommerz.com (leave empty to
    // disable online payment; the API then answers 503 PAYMENT_GATEWAY_NOT_CONFIGURED).
    SSLCOMMERZ_STORE_ID: z.string().default(""),
    SSLCOMMERZ_STORE_PASSWORD: z.string().default(""),
    SSLCOMMERZ_IS_SANDBOX: z
      .enum(["true", "false"], {
        error: "SSLCOMMERZ_IS_SANDBOX must be true or false",
      })
      .default("true")
      .transform((value) => value === "true"),
    // Public base URL of this API server, used for the gateway callback URLs.
    // Falls back to CLIENT_URL when empty (works locally through the /api proxy).
    SERVER_URL: z.preprocess(
      (value) => (typeof value === "string" ? value.trim() : value),
      z.union([z.literal(""), z.string().url()]).default("")
    ),

    // ---- AI Health Assistant: Google Gemini ----
    // Leave GEMINI_API_KEY empty to disable the assistant (503 AI_NOT_CONFIGURED).
    GEMINI_API_KEY: z.string().default(""),
    GEMINI_MODEL: z.string().trim().min(1).default("gemini-2.5-flash"),
    AI_ENABLED: z
      .enum(["true", "false"], { error: "AI_ENABLED must be true or false" })
      .default("true")
      .transform((value) => value === "true"),

    // ---- Seed accounts ----
    ADMIN_NAME: z.string().default("CareSync Admin"),
    ADMIN_EMAIL: z.string().default("admin@caresync.com"),
    ADMIN_PASSWORD: z.string().default(""),
    SEED_COMPLIANCE_ADMIN_EMAIL: z.string().default(""),
    SEED_COMPLIANCE_ADMIN_PASSWORD: z.string().default(""),
    // Demo patient / operator accounts created by `npm run seed`.
    SEED_PATIENT_EMAIL: z.string().default("patient@caresync.com"),
    SEED_PATIENT_PASSWORD: z.string().default(""),
    SEED_OPERATOR_EMAIL: z.string().default("doctor@caresync.com"),
    SEED_OPERATOR_PASSWORD: z.string().default(""),
  })
  .superRefine((data, ctx) => {
    if (data.JWT_SECRET.length < 32) {
      ctx.addIssue({
        code: "custom",
        path: ["JWT_SECRET"],
        message: "JWT_SECRET must be at least 32 characters long",
      });
    }
    if (data.NODE_ENV === "production" && data.JWT_SECRET === DEV_JWT_SECRET) {
      ctx.addIssue({
        code: "custom",
        path: ["JWT_SECRET"],
        message: "JWT_SECRET must be set to a strong secret in production",
      });
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("; ");
  throw new Error(`Invalid environment configuration: ${issues}`);
}

const raw = parsed.data;

export const env = {
  ...raw,
  clientOrigins: raw.CLIENT_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
};

export type Env = typeof env;
