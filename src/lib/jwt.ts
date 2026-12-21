import crypto from "node:crypto";
import jwt, { type JwtPayload, type SignOptions } from "jsonwebtoken";
import { env } from "../config/env.js";
import { ROLES, type Role } from "../types/auth.js";

export interface AuthTokenPayload extends JwtPayload {
  sub: string;
  role: Role;
  csrf: string;
}

export interface SignedAuthToken {
  token: string;
  csrfToken: string;
  maxAgeMs: number;
}

const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Creates a signed JWT for a user. The token contains the user's role and a
 * random CSRF token. The CSRF token is returned to the client as `csrfToken`
 * and must be sent back in the `X-CSRF-Token` header on every mutation.
 */
export function signAuthToken(user: {
  id: string;
  role: Role;
}): SignedAuthToken {
  const csrfToken = crypto.randomUUID();
  const token = jwt.sign({ role: user.role, csrf: csrfToken }, env.JWT_SECRET, {
    subject: user.id,
    expiresIn: env.JWT_EXPIRES_IN as SignOptions["expiresIn"],
  });

  const decoded = jwt.decode(token);
  const maxAgeMs =
    typeof decoded === "object" &&
    decoded?.exp !== undefined &&
    decoded?.iat !== undefined
      ? (decoded.exp - decoded.iat) * 1000
      : DEFAULT_MAX_AGE_MS;

  return { token, csrfToken, maxAgeMs };
}

/** Verifies signature and expiry. Returns null for any invalid token. */
export function verifyAuthToken(token: string): AuthTokenPayload | null {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET);
    if (typeof payload === "string") return null;

    const { sub, role, csrf } = payload;
    if (
      typeof sub !== "string" ||
      typeof csrf !== "string" ||
      !ROLES.includes(role as Role)
    ) {
      return null;
    }

    return payload as AuthTokenPayload;
  } catch {
    return null;
  }
}
