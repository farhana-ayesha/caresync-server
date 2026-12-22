import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { getDhakaDate } from "../src/lib/time.js";
import { Doctor } from "../src/models/doctor.model.js";
import { Slot } from "../src/models/slot.model.js";
import { User } from "../src/models/user.model.js";
import { seedDemoData } from "../src/services/demo-seed.service.js";
import { seedDepartments } from "../src/services/seed.service.js";
import { setupTestDatabase } from "./helpers/test-db.js";

setupTestDatabase();

const app = createApp();

const validConfig = {
  patientEmail: "patient@caresync.com",
  patientPassword: "Patient@1234",
  operatorEmail: "doctor@caresync.com",
  operatorPassword: "Doctor@1234",
};

describe("seedDemoData", () => {
  it("validates emails and passwords before writing anything", async () => {
    await seedDepartments();

    await expect(
      seedDemoData({ ...validConfig, patientPassword: "" })
    ).rejects.toThrow(/SEED_PATIENT_PASSWORD is required/);

    await expect(
      seedDemoData({ ...validConfig, operatorPassword: "weak" })
    ).rejects.toThrow(/SEED_OPERATOR_PASSWORD is invalid/);

    await expect(
      seedDemoData({ ...validConfig, patientEmail: "  " })
    ).rejects.toThrow(/SEED_PATIENT_EMAIL is required/);

    await expect(
      seedDemoData({ ...validConfig, operatorEmail: " PATIENT@caresync.com " })
    ).rejects.toThrow(/must be different/);

    expect(await User.countDocuments()).toBe(0);
    expect(await Doctor.countDocuments()).toBe(0);
    expect(await Slot.countDocuments()).toBe(0);
  });

  it("refuses to run before departments are seeded", async () => {
    await expect(seedDemoData(validConfig)).rejects.toThrow(
      /Departments missing/
    );

    expect(await User.countDocuments()).toBe(0);
    expect(await Doctor.countDocuments()).toBe(0);
  });

  it("creates demo accounts, approved doctors in every department and upcoming slots", async () => {
    await seedDepartments();
    const result = await seedDemoData(validConfig);

    expect(result).toMatchObject({
      patientEmail: "patient@caresync.com",
      patientStatus: "created",
      operatorEmail: "doctor@caresync.com",
      operatorStatus: "created",
      doctorProfiles: { created: 9, updated: 0 },
      slots: { existing: 0 },
    });
    expect(result.slots.created).toBe(36);

    const patient = await User.findOne({ email: "patient@caresync.com" });
    const operator = await User.findOne({ email: "doctor@caresync.com" });
    expect(patient).toMatchObject({
      role: "user",
      provider: "credentials",
      isSuspended: false,
      isComplianceAdmin: false,
    });
    expect(operator).toMatchObject({
      role: "operator",
      provider: "credentials",
      isSuspended: false,
      isComplianceAdmin: false,
    });

    expect(await User.countDocuments({ role: "operator" })).toBe(9);
    expect(await Doctor.countDocuments()).toBe(9);
    expect(
      await Doctor.countDocuments({
        verificationStatus: "approved",
        ownerSuspended: { $ne: true },
      })
    ).toBe(9);
    expect((await Doctor.distinct("department")).length).toBe(6);

    const operatorDoctor = await Doctor.findOne({ user: operator?._id });
    expect(operatorDoctor).toMatchObject({
      doctorName: "Dr. Farhana Rahman",
      verificationStatus: "approved",
      verifiedBadge: true,
      ownerSuspended: false,
    });

    const today = getDhakaDate();
    const slots = await Slot.find();
    expect(slots).toHaveLength(36);
    for (const slot of slots) {
      expect(slot.status).toBe("available");
      expect(slot.date > today).toBe(true);
    }

    // The public catalog lists the demo doctors and the demo accounts can log in.
    const catalog = await request(app).get("/api/doctors?limit=20");
    expect(catalog.status).toBe(200);
    expect(catalog.body.data).toHaveLength(9);

    const patientLogin = await request(app).post("/api/auth/login").send({
      email: "patient@caresync.com",
      password: "Patient@1234",
    });
    expect(patientLogin.status).toBe(200);
    expect(patientLogin.body.data.user.role).toBe("user");

    const operatorLogin = await request(app).post("/api/auth/login").send({
      email: "doctor@caresync.com",
      password: "Doctor@1234",
    });
    expect(operatorLogin.status).toBe(200);
    expect(operatorLogin.body.data.user.role).toBe("operator");
  });

  it("can be re-run safely without duplicating accounts, doctors or slots", async () => {
    await seedDepartments();
    await seedDemoData(validConfig);

    const usersBefore = await User.countDocuments();
    const doctorsBefore = await Doctor.countDocuments();
    const slotsBefore = await Slot.countDocuments();

    const second = await seedDemoData({
      ...validConfig,
      patientPassword: "NewPatient@1234",
      operatorPassword: "NewDoctor@1234",
    });

    expect(second.patientStatus).toBe("updated");
    expect(second.operatorStatus).toBe("updated");
    expect(second.doctorProfiles).toEqual({ created: 0, updated: 9 });
    expect(second.slots).toEqual({ created: 0, existing: slotsBefore });

    expect(await User.countDocuments()).toBe(usersBefore);
    expect(await Doctor.countDocuments()).toBe(doctorsBefore);
    expect(await Slot.countDocuments()).toBe(slotsBefore);

    // The new passwords work for both the demo accounts and extra doctors.
    const oldLogin = await request(app).post("/api/auth/login").send({
      email: "patient@caresync.com",
      password: "Patient@1234",
    });
    expect(oldLogin.status).toBe(401);

    const newPatientLogin = await request(app).post("/api/auth/login").send({
      email: "patient@caresync.com",
      password: "NewPatient@1234",
    });
    expect(newPatientLogin.status).toBe(200);

    const extraDoctorLogin = await request(app).post("/api/auth/login").send({
      email: "imtiaz.hossain@caresync.com",
      password: "NewDoctor@1234",
    });
    expect(extraDoctorLogin.status).toBe(200);
    expect(extraDoctorLogin.body.data.user.role).toBe("operator");
  });
});
