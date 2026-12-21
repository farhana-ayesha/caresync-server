import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { User } from "../src/models/user.model.js";
import { registerUser, extractCookie } from "./helpers/auth.js";
import { setupTestDatabase } from "./helpers/test-db.js";

const googleMocks = vi.hoisted(() => ({
  isGoogleAuthConfigured: vi.fn(() => true),
  verifyGoogleCredential: vi.fn(),
}));

vi.mock("../src/services/google.service.js", () => googleMocks);

const { verifyGoogleCredential, isGoogleAuthConfigured } = googleMocks;

setupTestDatabase();

const app = createApp();

const googleProfile = {
  sub: "google-user-123",
  email: "google.patient@example.com",
  emailVerified: true,
  name: "Google Patient",
  picture: "https://example.com/avatar.png",
};

describe("POST /api/auth/google", () => {
  beforeEach(() => {
    isGoogleAuthConfigured.mockReturnValue(true);
    verifyGoogleCredential.mockReset();
  });

  it("returns 503 when Google sign-in is not configured", async () => {
    isGoogleAuthConfigured.mockReturnValue(false);

    const res = await request(app)
      .post("/api/auth/google")
      .send({ credential: "some-google-credential-token" });

    expect(res.status).toBe(503);
    expect(res.body.code).toBe("GOOGLE_NOT_CONFIGURED");
  });

  it("rejects an invalid Google token with 401", async () => {
    verifyGoogleCredential.mockResolvedValue(null);

    const res = await request(app)
      .post("/api/auth/google")
      .send({ credential: "invalid-google-credential-token" });

    expect(res.status).toBe(401);
    expect(res.body.code).toBe("INVALID_GOOGLE_TOKEN");
    expect(await User.countDocuments()).toBe(0);
  });

  it("creates a new user with the standard patient role and starts a session", async () => {
    verifyGoogleCredential.mockResolvedValue(googleProfile);

    const res = await request(app)
      .post("/api/auth/google")
      .send({ credential: "valid-google-credential-token" });

    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({
      name: "Google Patient",
      email: "google.patient@example.com",
      role: "user",
      provider: "google",
      profileImage: "https://example.com/avatar.png",
    });
    expect(typeof res.body.data.csrfToken).toBe("string");
    expect(extractCookie(res)).toContain("caresync_token=");

    const saved = await User.findOne({ email: "google.patient@example.com" });
    expect(saved?.googleId).toBe("google-user-123");
    expect(saved?.role).toBe("user");
  });

  it("reuses the same account on later Google logins", async () => {
    verifyGoogleCredential.mockResolvedValue(googleProfile);

    await request(app)
      .post("/api/auth/google")
      .send({ credential: "token-one-valid" });
    const second = await request(app)
      .post("/api/auth/google")
      .send({ credential: "token-two-valid" });

    expect(second.status).toBe(200);
    expect(await User.countDocuments()).toBe(1);
  });

  it("links Google login to an existing password account without changing its role", async () => {
    await registerUser(app, {
      email: "google.patient@example.com",
      name: "Existing Operator",
      role: "operator",
    });

    verifyGoogleCredential.mockResolvedValue(googleProfile);
    const res = await request(app)
      .post("/api/auth/google")
      .send({ credential: "valid-google-credential-token" });

    expect(res.status).toBe(200);
    expect(res.body.data.user.role).toBe("operator");

    const saved = await User.findOne({ email: "google.patient@example.com" });
    expect(saved?.googleId).toBe("google-user-123");
    expect(await User.countDocuments()).toBe(1);
  });

  it("blocks suspended users from logging in with Google", async () => {
    verifyGoogleCredential.mockResolvedValue(googleProfile);
    await request(app)
      .post("/api/auth/google")
      .send({ credential: "token-one-valid" });
    await User.updateOne(
      { email: "google.patient@example.com" },
      { isSuspended: true }
    );

    const res = await request(app)
      .post("/api/auth/google")
      .send({ credential: "token-two-valid" });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe("ACCOUNT_SUSPENDED");
  });
});
