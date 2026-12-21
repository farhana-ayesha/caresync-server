import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { User } from "../src/models/user.model.js";
import { seedAdmins } from "../src/services/seed.service.js";
import { setupTestDatabase } from "./helpers/test-db.js";

setupTestDatabase();

const app = createApp();

const validConfig = {
  adminName: "CareSync Admin",
  adminEmail: "admin@caresync.com",
  adminPassword: "Admin@1234",
  complianceAdminEmail: "compliance@caresync.com",
  complianceAdminPassword: "Compliance@1234",
};

describe("seedAdmins", () => {
  it("aborts when required passwords or compliance email are missing", async () => {
    await expect(
      seedAdmins({ ...validConfig, adminPassword: "" })
    ).rejects.toThrow(/ADMIN_PASSWORD is required/);

    await expect(
      seedAdmins({ ...validConfig, complianceAdminEmail: "" })
    ).rejects.toThrow(/SEED_COMPLIANCE_ADMIN_EMAIL is required/);

    await expect(
      seedAdmins({ ...validConfig, complianceAdminPassword: "" })
    ).rejects.toThrow(/SEED_COMPLIANCE_ADMIN_PASSWORD is required/);

    expect(await User.countDocuments()).toBe(0);
  });

  it("rejects weak passwords and identical admin emails", async () => {
    await expect(
      seedAdmins({ ...validConfig, adminPassword: "weakpass" })
    ).rejects.toThrow(/ADMIN_PASSWORD is invalid/);

    await expect(
      seedAdmins({ ...validConfig, complianceAdminEmail: "ADMIN@caresync.com" })
    ).rejects.toThrow(/must be different from ADMIN_EMAIL/);

    expect(await User.countDocuments()).toBe(0);
  });

  it("creates both admin accounts and can be run again safely", async () => {
    const first = await seedAdmins(validConfig);
    expect(first.adminStatus).toBe("created");
    expect(first.complianceAdminStatus).toBe("created");

    const second = await seedAdmins({
      ...validConfig,
      adminPassword: "NewAdmin@1234",
    });
    expect(second.adminStatus).toBe("updated");
    expect(second.complianceAdminStatus).toBe("updated");
    expect(await User.countDocuments()).toBe(2);

    const admin = await User.findOne({ email: "admin@caresync.com" });
    const compliance = await User.findOne({ email: "compliance@caresync.com" });
    expect(admin).toMatchObject({ role: "admin", isComplianceAdmin: false });
    expect(compliance).toMatchObject({ role: "admin", isComplianceAdmin: true });

    // The updated password is the one that works for login.
    const oldPasswordLogin = await request(app).post("/api/auth/login").send({
      email: "admin@caresync.com",
      password: "Admin@1234",
    });
    expect(oldPasswordLogin.status).toBe(401);

    const login = await request(app).post("/api/auth/login").send({
      email: "admin@caresync.com",
      password: "NewAdmin@1234",
    });
    expect(login.status).toBe(200);
    expect(login.body.data.user).toMatchObject({
      role: "admin",
      isComplianceAdmin: false,
    });

    const complianceLogin = await request(app).post("/api/auth/login").send({
      email: "compliance@caresync.com",
      password: "Compliance@1234",
    });
    expect(complianceLogin.status).toBe(200);
    expect(complianceLogin.body.data.user).toMatchObject({
      role: "admin",
      isComplianceAdmin: true,
    });
  });
});
