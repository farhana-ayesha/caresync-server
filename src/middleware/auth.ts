import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { AppError } from "../lib/api-response.js";
import { AUTH_COOKIE_NAME } from "../lib/auth-cookie.js";
import { verifyAuthToken } from "../lib/jwt.js";
import { User, toPublicUser } from "../models/user.model.js";
import type { Role } from "../types/auth.js";

/**
 * Rejects the request with 401 unless it carries a valid auth cookie that
 * belongs to an existing, non-suspended user. On success attaches `req.user`
 * and `req.auth` for downstream handlers.
 */
export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const cookies = req.cookies as Record<string, string | undefined> | undefined;
  const token = cookies?.[AUTH_COOKIE_NAME];

  if (!token) {
    next(new AppError(401, "You must be logged in to continue", "UNAUTHORIZED"));
    return;
  }

  const payload = verifyAuthToken(token);
  if (!payload || !mongoose.isValidObjectId(payload.sub)) {
    next(
      new AppError(
        401,
        "Your session is invalid or has expired. Please log in again.",
        "UNAUTHORIZED"
      )
    );
    return;
  }

  const user = await User.findById(payload.sub);
  if (!user) {
    next(
      new AppError(
        401,
        "Your session is invalid or has expired. Please log in again.",
        "UNAUTHORIZED"
      )
    );
    return;
  }

  if (user.isSuspended) {
    next(
      new AppError(
        403,
        "Your account has been suspended. Please contact support.",
        "ACCOUNT_SUSPENDED"
      )
    );
    return;
  }

  req.user = toPublicUser(user);
  req.auth = { userId: user._id.toString(), role: user.role, csrf: payload.csrf };
  next();
}

/**
 * Must run after requireAuth. Allows only the listed roles, otherwise 403.
 */
export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, "You must be logged in to continue", "UNAUTHORIZED"));
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(
        new AppError(
          403,
          "You do not have permission to access this resource",
          "FORBIDDEN"
        )
      );
      return;
    }
    next();
  };
}
