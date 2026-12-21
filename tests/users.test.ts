import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { User } from "../src/models/user.model.js";
import { registerUser } from "./helpers/auth.js";
import { setupTestDatabase } from "./helpers/test-db.js";

setupTestDatabase();

const app = createApp();

describe("PATCH /api/users/me", () => {
  it("requires authentication", async () => {
    const res = await request(app)
      .patch("/api/users/me")
      .send({ name: "New Name" });

    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHORIZED");
  });

  it("requires the CSRF header for cookie-authenticated updates", async () => {
    const { cookie } = await registerUser(app);

    const res = await request(app)
      .patch("/api/users/me")
      .set("Cookie", cookie)
      .send({ name: "New Name" });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe("CSRF_TOKEN_INVALID");
  });

  it("updates the logged-in user's own profile fields", async () => {
    const { cookie, csrfToken } = await registerUser(app);

    const res = await request(app)
      .patch("/api/users/me")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", csrfToken)
      .send({
        name: "Dr. Nusrat Jahan",
        phone: "+880 1712-345678",
        bio: "Consultant with 10 years of experience in internal medicine.",
        profileImage: "https://i.ibb.co/example/avatar.png",
      });

    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({
      name: "Dr. Nusrat Jahan",
      phone: "+880 1712-345678",
      bio: "Consultant with 10 years of experience in internal medicine.",
      profileImage: "https://i.ibb.co/example/avatar.png",
    });
    expect(res.body.data.user).not.toHaveProperty("passwordHash");

    const saved = await User.findOne({ email: "patient@example.com" });
    expect(saved?.name).toBe("Dr. Nusrat Jahan");
    expect(saved?.phone).toBe("+880 1712-345678");
  });

  it("allows clearing optional fields with empty strings", async () => {
    const { cookie, csrfToken } = await registerUser(app);

    await request(app)
      .patch("/api/users/me")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", csrfToken)
      .send({ phone: "01712345678", bio: "Hello" });

    const res = await request(app)
      .patch("/api/users/me")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", csrfToken)
      .send({ phone: "", bio: "" });

    expect(res.status).toBe(200);
    expect(res.body.data.user.phone).toBeNull();
    expect(res.body.data.user.bio).toBeNull();
  });

  it("ignores attempts to change role, email or suspension status", async () => {
    const { cookie, csrfToken, user } = await registerUser(app);

    const res = await request(app)
      .patch("/api/users/me")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", csrfToken)
      .send({
        name: "Still A Patient",
        role: "admin",
        email: "hijack@example.com",
        isSuspended: true,
        isComplianceAdmin: true,
      });

    expect(res.status).toBe(200);
    const saved = await User.findById(user.id);
    expect(saved?.name).toBe("Still A Patient");
    expect(saved?.role).toBe("user");
    expect(saved?.email).toBe("patient@example.com");
    expect(saved?.isSuspended).toBe(false);
    expect(saved?.isComplianceAdmin).toBe(false);
  });

  it("validates name, phone and profile image URL", async () => {
    const { cookie, csrfToken } = await registerUser(app);

    const res = await request(app)
      .patch("/api/users/me")
      .set("Cookie", cookie)
      .set("X-CSRF-Token", csrfToken)
      .send({ name: "A", phone: "not-a-phone", profileImage: "not-a-url" });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    const fields = (res.body.errors as { field: string }[]).map((e) => e.field);
    expect(fields).toEqual(
      expect.arrayContaining(["name", "phone", "profileImage"])
    );
  });
});
