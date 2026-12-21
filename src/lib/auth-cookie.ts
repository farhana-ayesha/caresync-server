import type { Response } from "express";
import { env } from "../config/env.js";

export const AUTH_COOKIE_NAME = "caresync_token";

function baseCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: env.NODE_ENV === "production",
    path: "/",
  };
}

export function setAuthCookie(
  res: Response,
  token: string,
  maxAgeMs: number
): void {
  res.cookie(AUTH_COOKIE_NAME, token, {
    ...baseCookieOptions(),
    maxAge: maxAgeMs,
  });
}

export function clearAuthCookie(res: Response): void {
  res.clearCookie(AUTH_COOKIE_NAME, baseCookieOptions());
}
