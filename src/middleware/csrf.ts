import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { AppError } from "../lib/api-response.js";
import { AUTH_COOKIE_NAME } from "../lib/auth-cookie.js";
import { verifyAuthToken } from "../lib/jwt.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF protection for state-changing requests:
 * 1. If the browser sends an Origin header, it must be an allowed frontend origin.
 * 2. If the request carries a valid auth cookie, the `X-CSRF-Token` header must
 *    match the `csrf` claim inside the JWT.
 */
export function csrfProtection(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  if (SAFE_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const origin = req.get("origin");
  if (origin && !env.clientOrigins.includes(origin)) {
    next(
      new AppError(403, "Request origin is not allowed", "CSRF_ORIGIN_MISMATCH")
    );
    return;
  }

  const cookies = req.cookies as Record<string, string | undefined> | undefined;
  const token = cookies?.[AUTH_COOKIE_NAME];

  // Requests without a session cookie (e.g. login/register) have no ambient
  // authority to abuse, so the Origin check above is enough.
  if (!token) {
    next();
    return;
  }

  const payload = verifyAuthToken(token);
  // Invalid/expired cookies are rejected later by requireAuth on protected
  // routes. Only valid sessions need a matching CSRF header.
  if (!payload) {
    next();
    return;
  }

  const headerToken = req.get("x-csrf-token");
  if (!headerToken || headerToken !== payload.csrf) {
    next(new AppError(403, "Invalid or missing CSRF token", "CSRF_TOKEN_INVALID"));
    return;
  }

  next();
}
