import type { Express } from "express";
import request, { type Response } from "supertest";
import type { PublicUser } from "../../src/types/auth.js";

/** Joins all Set-Cookie header values into a single Cookie header value. */
export function extractCookie(res: Response): string {
  const setCookie = res.headers["set-cookie"];
  const cookies = Array.isArray(setCookie)
    ? setCookie
    : setCookie
      ? [setCookie]
      : [];
  return cookies.map((cookie) => cookie.split(";")[0]).join("; ");
}

export interface RegisterOverrides {
  name?: string;
  email?: string;
  password?: string;
  role?: "user" | "operator";
}

export interface RegisteredUser {
  res: Response;
  cookie: string;
  csrfToken: string;
  user: PublicUser;
  payload: Required<RegisterOverrides>;
}

/** Registers a user through the real API and returns their session details. */
export async function registerUser(
  app: Express,
  overrides: RegisterOverrides = {}
): Promise<RegisteredUser> {
  const payload: Required<RegisterOverrides> = {
    name: "Test Patient",
    email: "patient@example.com",
    password: "Password1",
    role: "user",
    ...overrides,
  };

  const res = await request(app).post("/api/auth/register").send(payload);
  return {
    res,
    cookie: extractCookie(res),
    csrfToken: res.body?.data?.csrfToken as string,
    user: res.body?.data?.user as PublicUser,
    payload,
  };
}
