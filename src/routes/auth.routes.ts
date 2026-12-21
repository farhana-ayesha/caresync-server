import { Router, type Response } from "express";
import { z } from "zod";
import { AppError, sendSuccess } from "../lib/api-response.js";
import { clearAuthCookie, setAuthCookie } from "../lib/auth-cookie.js";
import { signAuthToken } from "../lib/jwt.js";
import { hashPassword, passwordSchema, verifyPassword } from "../lib/password.js";
import { requireAuth } from "../middleware/auth.js";
import { User, toPublicUser } from "../models/user.model.js";
import {
  isGoogleAuthConfigured,
  verifyGoogleCredential,
} from "../services/google.service.js";
import type { PublicUser, Role } from "../types/auth.js";

export const authRouter = Router();

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email("Please enter a valid email address");

const registerSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(80, "Name must be at most 80 characters"),
  email: emailSchema,
  password: passwordSchema,
  // Admin accounts are never created through public registration.
  role: z.enum(["user", "operator"]).default("user"),
  profileImage: z
    .union([
      z.string().trim().url("Profile image must be a valid URL"),
      z.literal(""),
    ])
    .optional(),
});

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required"),
});

const googleSchema = z.object({
  credential: z.string().min(10, "Google credential is required"),
});

const INVALID_CREDENTIALS_MESSAGE = "Invalid email or password";

function respondWithSession(
  res: Response,
  user: { id: string; role: Role },
  publicUser: PublicUser,
  status: number,
  message: string
) {
  const { token, csrfToken, maxAgeMs } = signAuthToken(user);
  setAuthCookie(res, token, maxAgeMs);
  return sendSuccess(res, {
    status,
    message,
    data: { user: publicUser, csrfToken },
  });
}

// POST /api/auth/register
authRouter.post("/register", async (req, res) => {
  const data = registerSchema.parse(req.body);

  const existing = await User.findOne({ email: data.email });
  if (existing) {
    throw new AppError(409, "An account with this email already exists", "EMAIL_IN_USE", [
      { field: "email", message: "This email is already registered" },
    ]);
  }

  const passwordHash = await hashPassword(data.password);
  const user = await User.create({
    name: data.name,
    email: data.email,
    passwordHash,
    role: data.role,
    provider: "credentials",
    profileImage: data.profileImage || undefined,
  });

  const publicUser = toPublicUser(user);
  return respondWithSession(
    res,
    { id: publicUser.id, role: publicUser.role },
    publicUser,
    201,
    "Account created successfully"
  );
});

// POST /api/auth/login
authRouter.post("/login", async (req, res) => {
  const data = loginSchema.parse(req.body);

  const user = await User.findOne({ email: data.email }).select("+passwordHash");
  const passwordMatches =
    user?.passwordHash !== undefined &&
    (await verifyPassword(data.password, user.passwordHash));

  if (!user || !passwordMatches) {
    throw new AppError(401, INVALID_CREDENTIALS_MESSAGE, "INVALID_CREDENTIALS");
  }

  if (user.isSuspended) {
    throw new AppError(
      403,
      "Your account has been suspended. Please contact support.",
      "ACCOUNT_SUSPENDED"
    );
  }

  const publicUser = toPublicUser(user);
  return respondWithSession(
    res,
    { id: publicUser.id, role: publicUser.role },
    publicUser,
    200,
    "Logged in successfully"
  );
});

// POST /api/auth/google
authRouter.post("/google", async (req, res) => {
  const { credential } = googleSchema.parse(req.body);

  if (!isGoogleAuthConfigured()) {
    throw new AppError(
      503,
      "Google sign-in is not configured on the server",
      "GOOGLE_NOT_CONFIGURED"
    );
  }

  const profile = await verifyGoogleCredential(credential);
  if (!profile || !profile.emailVerified) {
    throw new AppError(
      401,
      "Google sign-in could not be verified. Please try again.",
      "INVALID_GOOGLE_TOKEN"
    );
  }

  let user = await User.findOne({
    $or: [{ googleId: profile.sub }, { email: profile.email }],
  });

  if (user) {
    if (user.isSuspended) {
      throw new AppError(
        403,
        "Your account has been suspended. Please contact support.",
        "ACCOUNT_SUSPENDED"
      );
    }

    // Link the Google account if this email was registered with a password.
    if (user.googleId !== profile.sub) {
      user.googleId = profile.sub;
    }
    if (!user.profileImage && profile.picture) {
      user.profileImage = profile.picture;
    }
    await user.save();
  } else {
    // New Google users always start with the standard patient role.
    user = await User.create({
      name: profile.name?.trim() || profile.email.split("@")[0],
      email: profile.email,
      role: "user",
      provider: "google",
      googleId: profile.sub,
      profileImage: profile.picture || undefined,
    });
  }

  const publicUser = toPublicUser(user);
  return respondWithSession(
    res,
    { id: publicUser.id, role: publicUser.role },
    publicUser,
    200,
    "Logged in with Google"
  );
});

// GET /api/auth/me
authRouter.get("/me", requireAuth, (req, res) => {
  return sendSuccess(res, {
    message: "Authenticated",
    data: { user: req.user, csrfToken: req.auth?.csrf },
  });
});

// POST /api/auth/logout
authRouter.post("/logout", (_req, res) => {
  clearAuthCookie(res);
  return sendSuccess(res, { message: "Logged out successfully", data: null });
});
