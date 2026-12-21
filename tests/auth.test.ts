import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { verifyPassword } from "../src/lib/password.js";
import { requireAuth, requireRole } from "../src/middleware/auth.js";
import { AppError } from "../src/lib/api-response.js";
import { User } from "../src/models/user.model.js";
import { extractCookie, registerUser } from "./helpers/auth.js";
import { setupTestDatabase } from "./helpers/test-db.js";

setupTestDatabase();

const app = createApp();

describe("POST /api/auth/register", () => {
  it("creates a patient account, hashes the password and sets an HttpOnly cookie", async () => {
    const { res, cookie, csrfToken, user } = await registerUser(app);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(user).toMatchObject({
      name: "Test Patient",
      email: "patient@example.com",
      role: "user",
      provider: "credentials",
    });
    expect(user).not.toHaveProperty("passwordHash");
    expect(typeof csrfToken).toBe("string");
    expect(csrfToken.length).toBeGreaterThan(10);

    const setCookie = res.headers["set-cookie"] as unknown as string[];
    expect(setCookie[0]).toContain("caresync_token=");
    expect(setCookie[0]).toContain("HttpOnly");
    expect(setCookie[0]).toContain("SameSite=Lax");
    expect(setCookie[0]).toContain("Path=/");
    expect(setCookie[0]).not.toContain("Secure");
    expect(setCookie[0]).not.toMatch(/Domain=/i);
    expect(cookie).toContain("caresync_token=");

    const saved = await User.findOne({ email: "patient@example.com" }).select(
      "+passwordHash"
    );
    expect(saved).not.toBeNull();
    expect(saved?.passwordHash).toBeDefined();
    expect(saved?.passwordHash).not.toBe("Password1");
    expect(await verifyPassword("Password1", saved!.passwordHash!)).toBe(true);
  });

  it("allows registering as an operator", async () => {
    const { res, user } = await registerUser(app, {
      email: "doctor@example.com",
      name: "Dr. Ayesha Rahman",
      role: "operator",
    });

    expect(res.status).toBe(201);
    expect(user.role).toBe("operator");
  });

  it("rejects weak passwords with field-level errors", async () => {
    const weakPasswords = ["Ab1", "password1", "PASSWORD1", "abc123"];

    for (const [index, password] of weakPasswords.entries()) {
      const { res } = await registerUser(app, {
        email: `weak${index}@example.com`,
        password,
      });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("VALIDATION_ERROR");
      expect(res.body.errors).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: "password" })])
      );
    }

    expect(await User.countDocuments()).toBe(0);
  });

  it("never allows public registration as admin", async () => {
    const res = await request(app).post("/api/auth/register").send({
      name: "Sneaky User",
      email: "sneaky@example.com",
      password: "Password1",
      role: "admin",
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    expect(await User.countDocuments()).toBe(0);
  });

  it("rejects duplicate emails with 409", async () => {
    await registerUser(app);
    const duplicate = await registerUser(app, { name: "Second Patient" });

    expect(duplicate.res.status).toBe(409);
    expect(duplicate.res.body.code).toBe("EMAIL_IN_USE");
    expect(await User.countDocuments()).toBe(1);
  });
});

describe("POST /api/auth/login", () => {
  beforeEach(async () => {
    await registerUser(app);
  });

  it("logs in with valid credentials and returns a fresh CSRF token", async () => {
    const res = await request(app).post("/api/auth/login").send({
      email: "PATIENT@example.com",
      password: "Password1",
    });

    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe("patient@example.com");
    expect(typeof res.body.data.csrfToken).toBe("string");
    expect(extractCookie(res)).toContain("caresync_token=");
  });

  it("rejects a wrong password with 401", async () => {
    const res = await request(app).post("/api/auth/login").send({
      email: "patient@example.com",
      password: "WrongPass1",
    });

    expect(res.status).toBe(401);
    expect(res.body.code).toBe("INVALID_CREDENTIALS");
  });

  it("rejects an unknown email with 401", async () => {
    const res = await request(app).post("/api/auth/login").send({
      email: "nobody@example.com",
      password: "Password1",
    });

    expect(res.status).toBe(401);
    expect(res.body.code).toBe("INVALID_CREDENTIALS");
  });

  it("blocks suspended accounts with 403 even with the right password", async () => {
    await User.updateOne({ email: "patient@example.com" }, { isSuspended: true });

    const res = await request(app).post("/api/auth/login").send({
      email: "patient@example.com",
      password: "Password1",
    });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe("ACCOUNT_SUSPENDED");
  });
});

describe("Session, CSRF and logout", () => {
  it("returns 401 from /api/auth/me without a session cookie", async () => {
    const res = await request(app).get("/api/auth/me");
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHORIZED");
  });

  it("returns the logged-in user and CSRF token from /api/auth/me", async () => {
    const { cookie, csrfToken, user } = await registerUser(app);

    const res = await request(app).get("/api/auth/me").set("Cookie", cookie);

    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe(user.id);
    expect(res.body.data.user.email).toBe("patient@example.com");
    expect(res.body.data.csrfToken).toBe(csrfToken);
  });

  it("rejects a tampered session cookie with 401", async () => {
    const { cookie } = await registerUser(app);
    const tampered = `${cookie}tampered`;

    const res = await request(app).get("/api/auth/me").set("Cookie", tampered);
    expect(res.status).toBe(401);
  });

  it("requires a matching X-CSRF-Token header for logout", async () => {
    const { cookie } = await registerUser(app);

    const withoutToken = await request(app)
      .post("/api/auth/logout")
      .set("Cookie", cookie);
    expect(withoutToken.status).toBe(403);
    expect(withoutToken.body.code).toBe("CSRF_TOKEN_INVALID");

    const wrongToken = await request(app)
      .post("/api/auth/logout")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", "not-the-right-token");
    expect(wrongToken.status).toBe(403);
    expect(wrongToken.body.code).toBe("CSRF_TOKEN_INVALID");
  });

  it("rejects state-changing requests from a disallowed Origin", async () => {
    const { cookie, csrfToken } = await registerUser(app);

    const res = await request(app)
      .post("/api/auth/logout")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", csrfToken)
      .set("Origin", "https://evil.example.com");

    // The CORS allowlist rejects unknown browser origins before CSRF runs.
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("FORBIDDEN");
    expect(res.body.message).toBe("Origin not allowed");
  });

  it("logs out with a valid CSRF token and clears the cookie", async () => {
    const { cookie, csrfToken } = await registerUser(app);

    const res = await request(app)
      .post("/api/auth/logout")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", csrfToken)
      .set("Origin", "http://localhost:3000");

    expect(res.status).toBe(200);
    const setCookie = res.headers["set-cookie"] as unknown as string[];
    expect(setCookie[0]).toContain("caresync_token=;");
    expect(setCookie[0]).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it("does not allow a deleted user's cookie to access protected routes", async () => {
    const { cookie, user } = await registerUser(app);
    await User.deleteOne({ _id: user.id });

    const res = await request(app).get("/api/auth/me").set("Cookie", cookie);
    expect(res.status).toBe(401);
  });
});

describe("Role-based middleware (Challenge 3 foundation)", () => {
  function createProbeApp() {
    const probe = express();
    probe.use(express.json());
    probe.use(cookieParser());
    probe.get("/api/probe/protected", requireAuth, (req, res) => {
      res.json({ success: true, data: { userId: req.user?.id } });
    });
    probe.get(
      "/api/probe/operator",
      requireAuth,
      requireRole("operator"),
      (_req, res) => {
        res.json({ success: true, data: { area: "operator" } });
      }
    );
    probe.get("/api/probe/admin", requireAuth, requireRole("admin"), (_req, res) => {
      res.json({ success: true, data: { area: "admin" } });
    });
    probe.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      if (error instanceof AppError) {
        res.status(error.statusCode).json({ success: false, code: error.code, message: error.message });
        return;
      }
      res.status(500).json({ success: false, code: "INTERNAL_ERROR" });
    });
    return probe;
  }

  const probeApp = createProbeApp();

  it("returns 401 for unauthenticated requests to protected routes", async () => {
    for (const path of ["/api/probe/protected", "/api/probe/operator", "/api/probe/admin"]) {
      const res = await request(probeApp).get(path);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("UNAUTHORIZED");
    }
  });

  it("returns 403 when a patient tries operator or admin routes", async () => {
    const { cookie } = await registerUser(app);

    const operatorRes = await request(probeApp)
      .get("/api/probe/operator")
      .set("Cookie", cookie);
    expect(operatorRes.status).toBe(403);
    expect(operatorRes.body.code).toBe("FORBIDDEN");

    const adminRes = await request(probeApp)
      .get("/api/probe/admin")
      .set("Cookie", cookie);
    expect(adminRes.status).toBe(403);
    expect(adminRes.body.code).toBe("FORBIDDEN");

    const protectedRes = await request(probeApp)
      .get("/api/probe/protected")
      .set("Cookie", cookie);
    expect(protectedRes.status).toBe(200);
  });

  it("allows operators on operator routes but not admin routes", async () => {
    const { cookie } = await registerUser(app, {
      email: "operator@example.com",
      name: "Dr. Karim",
      role: "operator",
    });

    const operatorRes = await request(probeApp)
      .get("/api/probe/operator")
      .set("Cookie", cookie);
    expect(operatorRes.status).toBe(200);

    const adminRes = await request(probeApp)
      .get("/api/probe/admin")
      .set("Cookie", cookie);
    expect(adminRes.status).toBe(403);
  });

  it("allows admins on admin routes, and rejects suspended users with 403", async () => {
    const { cookie, user } = await registerUser(app, {
      email: "admin@example.com",
      name: "CareSync Admin",
    });
    await User.updateOne({ _id: user.id }, { role: "admin" });
    // Promote in the database: requireAuth reads the current role, so the
    // existing cookie works without logging in again.
    const adminRes = await request(probeApp)
      .get("/api/probe/admin")
      .set("Cookie", cookie);
    expect(adminRes.status).toBe(200);

    await User.updateOne({ _id: user.id }, { isSuspended: true });
    const suspendedRes = await request(probeApp)
      .get("/api/probe/admin")
      .set("Cookie", cookie);
    expect(suspendedRes.status).toBe(403);
    expect(suspendedRes.body.code).toBe("ACCOUNT_SUSPENDED");
  });
});
