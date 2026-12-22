import mongoose from "mongoose";
import request, { type Response as SupertestResponse } from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { Appointment } from "../src/models/appointment.model.js";
import { AuditLog } from "../src/models/audit-log.model.js";
import { Department } from "../src/models/department.model.js";
import { Doctor } from "../src/models/doctor.model.js";
import { Payment } from "../src/models/payment.model.js";
import { Slot } from "../src/models/slot.model.js";
import { User } from "../src/models/user.model.js";
import type {
  AdminAuditLogEntry,
  AdminDoctorSummary,
  AdminOverview,
  AdminUserSummary,
} from "../src/types/admin.js";
import type { PublicDoctor } from "../src/types/catalog.js";
import type { PublicPayment } from "../src/types/payment.js";
import { registerUser, type RegisteredUser } from "./helpers/auth.js";
import {
  authHeaders,
  createAdminSession,
  createOperatorWithDoctor,
  createPatient,
  postSlot,
  seedCatalog,
  futureDate,
  type AuthSession,
  type OperatorFixture,
} from "./helpers/booking.js";
import { setupTestDatabase } from "./helpers/test-db.js";

setupTestDatabase();

const app = createApp();

let doctorA: OperatorFixture;
let doctorB: OperatorFixture;
let patientOne: RegisteredUser;
let patientTwo: RegisteredUser;
let admin: AuthSession;
let cardiologyId: string;
let neurologyId: string;

function binaryParser(
  res: SupertestResponse,
  callback: (error: Error | null, body: Buffer) => void
): void {
  const chunks: Buffer[] = [];
  res.on("data", (chunk: Buffer) => chunks.push(chunk));
  res.on("end", () => callback(null, Buffer.concat(chunks)));
}

function profilePayload(overrides: Record<string, unknown> = {}) {
  return {
    departmentId: cardiologyId,
    specialization: "Interventional Cardiology",
    qualifications: "MBBS, FCPS (Cardiology), Fellowship in Interventional Cardiology",
    experienceYears: 14,
    licenseNumber: "BMDC-A-54321",
    licenseDocumentUrl: "https://i.ibb.co/example/bmdc-certificate.jpg",
    clinicName: "Labaid Cardiac Hospital",
    clinicAddress: "House 1, Road 12, Dhanmondi",
    city: "Dhaka",
    area: "Dhanmondi",
    consultationFee: 1500,
    ...overrides,
  };
}

function getOperatorProfile(session: AuthSession | RegisteredUser | null) {
  const req = request(app).get("/api/operator/profile");
  if (session) req.set(authHeaders(session));
  return req;
}

function putOperatorProfile(
  session: AuthSession | RegisteredUser,
  body: Record<string, unknown> = profilePayload()
) {
  return request(app)
    .put("/api/operator/profile")
    .set(authHeaders(session))
    .send(body);
}

/** Registers an operator and submits their doctor profile through the API. */
async function createApplicant(
  email: string,
  name: string,
  overrides: Record<string, unknown> = {}
): Promise<{ session: RegisteredUser; doctorId: string }> {
  const session = await registerUser(app, {
    name,
    email,
    password: "Password1",
    role: "operator",
  });
  const res = await putOperatorProfile(session, profilePayload(overrides));
  if (res.status !== 201) {
    throw new Error(`Profile setup failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return { session, doctorId: res.body.data.profile.id as string };
}

/** Books a slot through the real API, then sets the final status directly. */
async function createAppointment(
  fixture: OperatorFixture,
  startTime: string,
  options: {
    fee: number;
    date: string;
    status: "pending" | "confirmed" | "in-progress" | "completed" | "cancelled";
    paymentStatus: "paid" | "unpaid";
  },
  patient: RegisteredUser = patientOne
): Promise<string> {
  const slotRes = await postSlot(app, fixture.session, {
    startTime,
    endTime: `${String(Number(startTime.slice(0, 2)) + 1).padStart(2, "0")}:00`,
    consultationFee: options.fee,
  });
  expect(slotRes.status).toBe(201);

  const bookingRes = await request(app)
    .post("/api/appointments")
    .set(authHeaders(patient))
    .send({
      slotId: slotRes.body.data.id,
      symptoms: "Chest tightness and shortness of breath for two days",
    });
  expect(bookingRes.status).toBe(201);

  await Appointment.updateOne(
    { _id: bookingRes.body.data.id },
    {
      $set: {
        date: options.date,
        status: options.status,
        paymentStatus: options.paymentStatus,
      },
    }
  );
  return bookingRes.body.data.id as string;
}

beforeEach(async () => {
  await seedCatalog();
  const cardiology = await Department.findOne({ slug: "cardiology" });
  const neurology = await Department.findOne({ slug: "neurology" });
  cardiologyId = cardiology!._id.toString();
  neurologyId = neurology!._id.toString();

  doctorA = await createOperatorWithDoctor(app, {
    email: "doctor.a@example.com",
    name: "Dr. Ayesha Rahman",
    consultationFee: 800,
  });
  doctorB = await createOperatorWithDoctor(app, {
    email: "doctor.b@example.com",
    name: "Dr. Kamrul Hasan",
    consultationFee: 2000,
  });
  patientOne = await createPatient(app, "patient.one@example.com", "Rafiq Ahmed");
  patientTwo = await createPatient(app, "patient.two@example.com", "Shamima Nasrin");
  admin = await createAdminSession(app);
});

describe("Operator doctor profile (/api/operator/profile)", () => {
  it("requires an operator account and returns a null profile before setup", async () => {
    const unauth = await getOperatorProfile(null);
    expect(unauth.status).toBe(401);

    expect((await getOperatorProfile(patientOne)).status).toBe(403);
    expect((await getOperatorProfile(admin)).status).toBe(403);

    const freshOperator = await registerUser(app, {
      name: "Dr. New Operator",
      email: "operator.new@example.com",
      password: "Password1",
      role: "operator",
    });
    const res = await getOperatorProfile(freshOperator);
    expect(res.status).toBe(200);
    expect(res.body.data.profile).toBeNull();
  });

  it("validates the submitted profile fields", async () => {
    const freshOperator = await registerUser(app, {
      name: "Dr. New Operator",
      email: "operator.new@example.com",
      password: "Password1",
      role: "operator",
    });

    const badDepartment = await putOperatorProfile(
      freshOperator,
      profilePayload({ departmentId: "not-an-id" })
    );
    expect(badDepartment.status).toBe(400);
    expect(badDepartment.body.code).toBe("VALIDATION_ERROR");
    expect(badDepartment.body.errors[0].field).toBe("departmentId");

    const badUrl = await putOperatorProfile(
      freshOperator,
      profilePayload({ licenseDocumentUrl: "not-a-link" })
    );
    expect(badUrl.status).toBe(400);
    expect(badUrl.body.errors[0].field).toBe("licenseDocumentUrl");

    const missingFields = await putOperatorProfile(freshOperator, {
      departmentId: cardiologyId,
    });
    expect(missingFields.status).toBe(400);
    expect(Array.isArray(missingFields.body.errors)).toBe(true);

    expect(await Doctor.countDocuments()).toBe(2);
  });

  it("creates a pending profile from the session and keeps approved profiles live", async () => {
    const applicant = await registerUser(app, {
      name: "Dr. Nusrat Jahan",
      email: "dr.nusrat@example.com",
      password: "Password1",
      role: "operator",
    });

    // A doctorName in the body is ignored: the name comes from the session.
    const created = await putOperatorProfile(applicant, {
      ...profilePayload(),
      doctorName: "Dr. Fake Name",
    });
    expect(created.status).toBe(201);
    expect(created.body.data.profile).toMatchObject({
      doctorName: "Dr. Nusrat Jahan",
      userId: applicant.user.id,
      specialization: "Interventional Cardiology",
      licenseNumber: "BMDC-A-54321",
      licenseDocumentUrl: "https://i.ibb.co/example/bmdc-certificate.jpg",
      area: "Dhanmondi",
      consultationFee: 1500,
      verificationStatus: "pending",
      verificationNote: null,
      verifiedBadge: false,
    });
    expect(created.body.data.profile.department).toEqual({
      id: cardiologyId,
      name: "Cardiology",
      slug: "cardiology",
    });

    const fetched = await getOperatorProfile(applicant);
    expect(fetched.status).toBe(200);
    expect(fetched.body.data.profile.id).toBe(created.body.data.profile.id);

    // Approve, then edit the fee: an approved profile must stay approved.
    const approved = await request(app)
      .patch(`/api/admin/doctors/${created.body.data.profile.id}/verification`)
      .set(authHeaders(admin))
      .send({ action: "approve" });
    expect(approved.status).toBe(200);

    const edited = await putOperatorProfile(
      applicant,
      profilePayload({ consultationFee: 1800, clinicName: "United Hospital" })
    );
    expect(edited.status).toBe(200);
    expect(edited.body.data.profile.verificationStatus).toBe("approved");
    expect(edited.body.data.profile.consultationFee).toBe(1800);
    expect(edited.body.data.profile.clinicName).toBe("United Hospital");
  });

  it("sends rejected profiles back for review when resubmitted", async () => {
    const applicant = await createApplicant(
      "dr.rejected@example.com",
      "Dr. Sajid Karim",
      { departmentId: neurologyId, licenseNumber: "BMDC-B-77889" }
    );

    const rejected = await request(app)
      .patch(`/api/admin/doctors/${applicant.doctorId}/verification`)
      .set(authHeaders(admin))
      .send({
        action: "reject",
        note: "The uploaded BMDC certificate image is blurred. Please upload a clear scan.",
      });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.verificationStatus).toBe("rejected");

    const afterReject = await getOperatorProfile(applicant.session);
    expect(afterReject.body.data.profile.verificationStatus).toBe("rejected");
    expect(afterReject.body.data.profile.verificationNote).toContain("blurred");

    const resubmitted = await putOperatorProfile(
      applicant.session,
      profilePayload({
        departmentId: neurologyId,
        licenseNumber: "BMDC-B-77889",
        licenseDocumentUrl: "https://i.ibb.co/example/clear-scan.jpg",
      })
    );
    expect(resubmitted.status).toBe(200);
    expect(resubmitted.body.data.profile.verificationStatus).toBe("pending");
    expect(resubmitted.body.data.profile.verificationNote).toBeNull();
    expect(resubmitted.body.data.profile.licenseDocumentUrl).toBe(
      "https://i.ibb.co/example/clear-scan.jpg"
    );
  });
});

describe("Admin access control and doctor verification", () => {
  it("blocks unauthenticated, patient and operator requests to /api/admin/*", async () => {
    const paths = [
      "/api/admin/overview",
      "/api/admin/doctors",
      "/api/admin/users",
      "/api/admin/payments",
      "/api/admin/audit-logs",
    ];

    for (const path of paths) {
      const unauth = await request(app).get(path);
      expect(unauth.status).toBe(401);

      for (const session of [patientOne, doctorA.session]) {
        const res = await request(app).get(path).set(authHeaders(session));
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("FORBIDDEN");
      }
    }

    const forbiddenPatch = await request(app)
      .patch(`/api/admin/users/${patientOne.user.id}/role`)
      .set(authHeaders(patientOne))
      .send({ role: "operator" });
    expect(forbiddenPatch.status).toBe(403);
  });

  it("lists doctor applications and approves or rejects them", async () => {
    const applicant = await createApplicant(
      "dr.application@example.com",
      "Dr. Tanjila Akter"
    );

    const pendingList = await request(app)
      .get("/api/admin/doctors?status=pending&q=tanjila")
      .set(authHeaders(admin));
    expect(pendingList.status).toBe(200);
    expect(pendingList.body.meta.total).toBe(1);
    const listed = pendingList.body.data[0] as AdminDoctorSummary;
    expect(listed.id).toBe(applicant.doctorId);
    expect(listed.owner.email).toBe("dr.application@example.com");
    expect(listed.licenseNumber).toBe("BMDC-A-54321");
    expect(listed.licenseDocumentUrl).toBe(
      "https://i.ibb.co/example/bmdc-certificate.jpg"
    );

    // Before approval the doctor is not in the public catalog.
    const hiddenCatalog = await request(app).get("/api/doctors?q=tanjila");
    expect(hiddenCatalog.status).toBe(200);
    expect(hiddenCatalog.body.data).toHaveLength(0);

    // Rejecting requires a reason.
    const rejectWithoutNote = await request(app)
      .patch(`/api/admin/doctors/${applicant.doctorId}/verification`)
      .set(authHeaders(admin))
      .send({ action: "reject" });
    expect(rejectWithoutNote.status).toBe(400);
    expect(rejectWithoutNote.body.errors[0].field).toBe("note");

    const rejected = await request(app)
      .patch(`/api/admin/doctors/${applicant.doctorId}/verification`)
      .set(authHeaders(admin))
      .send({
        action: "reject",
        note: "BMDC registration number does not match the uploaded certificate.",
      });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.verificationStatus).toBe("rejected");
    expect(rejected.body.data.verificationNote).toContain("does not match");
    expect(rejected.body.data.verifiedBadge).toBe(false);

    // A rejected doctor cannot receive a badge yet.
    const badgeTooEarly = await request(app)
      .patch(`/api/admin/doctors/${applicant.doctorId}/badge`)
      .set(authHeaders(admin))
      .send({ verifiedBadge: true });
    expect(badgeTooEarly.status).toBe(409);
    expect(badgeTooEarly.body.code).toBe("DOCTOR_NOT_APPROVED");

    const approved = await request(app)
      .patch(`/api/admin/doctors/${applicant.doctorId}/verification`)
      .set(authHeaders(admin))
      .send({ action: "approve" });
    expect(approved.status).toBe(200);
    expect(approved.body.data.verificationStatus).toBe("approved");
    expect(approved.body.data.verificationNote).toBeNull();
    expect(approved.body.data.verifiedBadge).toBe(true);

    const publicCatalog = await request(app).get("/api/doctors?q=tanjila");
    expect(publicCatalog.status).toBe(200);
    expect(publicCatalog.body.data).toHaveLength(1);
    expect((publicCatalog.body.data[0] as PublicDoctor).verifiedBadge).toBe(true);

    // Toggle the badge off and on again.
    const badgeOff = await request(app)
      .patch(`/api/admin/doctors/${applicant.doctorId}/badge`)
      .set(authHeaders(admin))
      .send({ verifiedBadge: false });
    expect(badgeOff.status).toBe(200);
    expect(badgeOff.body.data.verifiedBadge).toBe(false);

    const catalogAfterToggle = await request(app).get("/api/doctors?q=tanjila");
    expect((catalogAfterToggle.body.data[0] as PublicDoctor).verifiedBadge).toBe(
      false
    );

    // Every oversight action is written to the audit trail.
    const logs = await AuditLog.find().sort({ createdAt: 1 });
    const actions = logs.map((log) => log.action);
    expect(actions).toContain("doctor.verification.rejected");
    expect(actions).toContain("doctor.verification.approved");
    expect(actions).toContain("doctor.badge.updated");
  });

  it("suspends and reactivates accounts and hides suspended doctors publicly", async () => {
    const slotRes = await postSlot(app, doctorA.session);
    expect(slotRes.status).toBe(201);
    const slotId = slotRes.body.data.id as string;

    const missingReason = await request(app)
      .patch(`/api/admin/users/${doctorA.session.user.id}/suspension`)
      .set(authHeaders(admin))
      .send({ suspended: true });
    expect(missingReason.status).toBe(400);
    expect(missingReason.body.errors[0].field).toBe("reason");

    const suspended = await request(app)
      .patch(`/api/admin/users/${doctorA.session.user.id}/suspension`)
      .set(authHeaders(admin))
      .send({
        suspended: true,
        reason: "BMDC license renewal document could not be verified.",
      });
    expect(suspended.status).toBe(200);
    expect(suspended.body.data.isSuspended).toBe(true);
    expect(suspended.body.data.role).toBe("operator");

    const storedDoctor = await Doctor.findById(doctorA.doctor._id);
    expect(storedDoctor?.ownerSuspended).toBe(true);

    // Hidden from the public catalog, profile and slot list.
    const search = await request(app).get("/api/doctors?q=Ayesha");
    expect(search.status).toBe(200);
    expect(search.body.data).toHaveLength(0);

    const publicProfile = await request(app).get(
      `/api/doctors/${doctorA.doctor._id.toString()}`
    );
    expect(publicProfile.status).toBe(404);

    const publicSlots = await request(app).get(
      `/api/doctors/${doctorA.doctor._id.toString()}/slots`
    );
    expect(publicSlots.status).toBe(404);

    // New bookings are rejected while the doctor is suspended.
    const booking = await request(app)
      .post("/api/appointments")
      .set(authHeaders(patientOne))
      .send({
        slotId,
        symptoms: "Chest tightness and shortness of breath for two days",
      });
    expect(booking.status).toBe(409);
    expect(booking.body.code).toBe("DOCTOR_NOT_AVAILABLE");
    const slotAfter = await Slot.findById(slotId);
    expect(slotAfter?.status).toBe("available");

    // The suspended doctor cannot log in or use an existing session.
    const login = await request(app)
      .post("/api/auth/login")
      .send({ email: "doctor.a@example.com", password: "Password1" });
    expect(login.status).toBe(403);
    expect(login.body.code).toBe("ACCOUNT_SUSPENDED");
    const existingSession = await getOperatorProfile(doctorA.session);
    expect(existingSession.status).toBe(403);
    expect(existingSession.body.code).toBe("ACCOUNT_SUSPENDED");

    // Suspended doctors cannot be approved or rejected until reactivated.
    const reviewWhileSuspended = await request(app)
      .patch(`/api/admin/doctors/${doctorA.doctor._id.toString()}/verification`)
      .set(authHeaders(admin))
      .send({ action: "reject", note: "Suspended account review" });
    expect(reviewWhileSuspended.status).toBe(409);
    expect(reviewWhileSuspended.body.code).toBe("ACCOUNT_SUSPENDED");

    const reactivated = await request(app)
      .patch(`/api/admin/users/${doctorA.session.user.id}/suspension`)
      .set(authHeaders(admin))
      .send({ suspended: false });
    expect(reactivated.status).toBe(200);
    expect(reactivated.body.data.isSuspended).toBe(false);

    const doctorAfter = await Doctor.findById(doctorA.doctor._id);
    expect(doctorAfter?.ownerSuspended).toBe(false);
    const profileAfter = await request(app).get(
      `/api/doctors/${doctorA.doctor._id.toString()}`
    );
    expect(profileAfter.status).toBe(200);
  });

  it("protects admin accounts and enforces user role rules", async () => {
    const adminUser = await User.findOne({ email: "admin@example.com" });
    expect(adminUser).not.toBeNull();

    const suspendAdmin = await request(app)
      .patch(`/api/admin/users/${adminUser!._id.toString()}/suspension`)
      .set(authHeaders(admin))
      .send({ suspended: true, reason: "Attempting to suspend an administrator" });
    expect(suspendAdmin.status).toBe(403);
    expect(suspendAdmin.body.code).toBe("ADMIN_PROTECTED");

    const changeAdminRole = await request(app)
      .patch(`/api/admin/users/${adminUser!._id.toString()}/role`)
      .set(authHeaders(admin))
      .send({ role: "operator" });
    expect(changeAdminRole.status).toBe(403);
    expect(changeAdminRole.body.code).toBe("ADMIN_PROTECTED");

    // Promote a patient to operator, then return them to patient.
    const promoted = await request(app)
      .patch(`/api/admin/users/${patientOne.user.id}/role`)
      .set(authHeaders(admin))
      .send({ role: "operator" });
    expect(promoted.status).toBe(200);
    expect(promoted.body.data.role).toBe("operator");
    expect(promoted.body.data.hasDoctorProfile).toBe(false);

    const invalidRole = await request(app)
      .patch(`/api/admin/users/${patientOne.user.id}/role`)
      .set(authHeaders(admin))
      .send({ role: "admin" });
    expect(invalidRole.status).toBe(400);

    const demoted = await request(app)
      .patch(`/api/admin/users/${patientOne.user.id}/role`)
      .set(authHeaders(admin))
      .send({ role: "user" });
    expect(demoted.status).toBe(200);
    expect(demoted.body.data.role).toBe("user");

    // An operator who owns a doctor profile keeps the operator role.
    const blockedDemotion = await request(app)
      .patch(`/api/admin/users/${doctorA.session.user.id}/role`)
      .set(authHeaders(admin))
      .send({ role: "user" });
    expect(blockedDemotion.status).toBe(409);
    expect(blockedDemotion.body.code).toBe("DOCTOR_PROFILE_EXISTS");

    // User list supports role, status and search filters.
    const operators = await request(app)
      .get("/api/admin/users?role=operator&q=example.com")
      .set(authHeaders(admin));
    expect(operators.status).toBe(200);
    expect(operators.body.meta.total).toBe(2);
    const operatorRows = operators.body.data as AdminUserSummary[];
    expect(operatorRows.every((row) => row.role === "operator")).toBe(true);
    expect(operatorRows.every((row) => row.hasDoctorProfile)).toBe(true);
  });
});

describe("Admin overview analytics, transaction audit and audit trail", () => {
  it("returns platform overview analytics from aggregation pipelines", async () => {
    // A third operator with a pending application.
    await createApplicant("dr.neurology@example.com", "Dr. Farhana Islam", {
      departmentId: neurologyId,
      specialization: "Neurology",
      licenseNumber: "BMDC-C-11002",
    });

    // Cardiology appointments spread across months.
    const janCompleted = await createAppointment(doctorA, "09:00", {
      date: "2026-01-15",
      fee: 1000,
      status: "completed",
      paymentStatus: "paid",
    });
    await createAppointment(doctorA, "10:00", {
      date: "2026-02-05",
      fee: 800,
      status: "confirmed",
      paymentStatus: "paid",
    });
    await createAppointment(doctorA, "11:00", {
      date: "2026-03-10",
      fee: 600,
      status: "pending",
      paymentStatus: "unpaid",
    });
    const janCardiology = await createAppointment(doctorB, "09:00", {
      date: "2026-01-20",
      fee: 2000,
      status: "completed",
      paymentStatus: "paid",
    });
    await createAppointment(doctorB, "10:00", {
      date: "2026-02-11",
      fee: 1200,
      status: "cancelled",
      paymentStatus: "unpaid",
    });

    // Two paid payment records for the paidPayments counter.
    await Payment.create([
      {
        appointment: janCompleted,
        patient: patientOne.user.id,
        doctor: doctorA.doctor._id,
        amount: 1000,
        tranId: "CS-ADMIN-0001",
        status: "paid",
        receiptNumber: "CSR-ADMIN0001",
      },
      {
        appointment: janCardiology,
        patient: patientTwo.user.id,
        doctor: doctorB.doctor._id,
        amount: 2000,
        tranId: "CS-ADMIN-0002",
        status: "paid",
        receiptNumber: "CSR-ADMIN0002",
      },
    ]);

    const res = await request(app)
      .get("/api/admin/overview")
      .set(authHeaders(admin));
    expect(res.status).toBe(200);

    const overview = res.body.data as AdminOverview;
    expect(overview.users).toEqual({
      total: 6,
      patients: 2,
      operators: 3,
      admins: 1,
      suspended: 0,
    });
    expect(overview.doctors).toEqual({
      total: 3,
      approved: 2,
      pending: 1,
      rejected: 0,
      incomplete: 0,
      suspended: 0,
    });
    expect(overview.appointments).toEqual({
      total: 5,
      active: 2,
      completed: 2,
      cancelled: 1,
    });
    expect(overview.totalRevenue).toBe(3800);
    expect(overview.paidPayments).toBe(2);
    expect(overview.monthlyRevenue).toEqual([
      { month: "2026-01", revenue: 3000, appointments: 2 },
      { month: "2026-02", revenue: 800, appointments: 1 },
    ]);
    expect(overview.topSpecialties).toEqual([
      {
        departmentId: cardiologyId,
        name: "Cardiology",
        slug: "cardiology",
        doctors: 2,
        approvedDoctors: 2,
        appointments: 4,
        revenue: 3800,
      },
      {
        departmentId: neurologyId,
        name: "Neurology",
        slug: "neurology",
        doctors: 1,
        approvedDoctors: 0,
        appointments: 0,
        revenue: 0,
      },
    ]);
  });

  it("returns an empty overview on a fresh platform", async () => {
    await Promise.all([
      Appointment.deleteMany({}),
      Doctor.deleteMany({}),
      Payment.deleteMany({}),
      Slot.deleteMany({}),
      User.deleteMany({ role: { $ne: "admin" } }),
    ]);

    const res = await request(app)
      .get("/api/admin/overview")
      .set(authHeaders(admin));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      totalRevenue: 0,
      paidPayments: 0,
      monthlyRevenue: [],
      topSpecialties: [],
      users: { total: 1, patients: 0, operators: 0, admins: 1, suspended: 0 },
      doctors: { total: 0, approved: 0, pending: 0, rejected: 0, incomplete: 0, suspended: 0 },
      appointments: { total: 0, active: 0, completed: 0, cancelled: 0 },
    });
  });

  it("audits payments with filters and records admin oversight views", async () => {
    const appointmentId = await createAppointment(doctorA, "09:00", {
      date: "2026-02-05",
      fee: 800,
      status: "confirmed",
      paymentStatus: "paid",
    });
    const appointmentObjectId = new mongoose.Types.ObjectId(appointmentId);

    const [paid, failed] = await Payment.create([
      {
        appointment: appointmentObjectId,
        patient: patientOne.user.id,
        doctor: doctorA.doctor._id,
        amount: 800,
        tranId: "CS-AUDIT-PAID-001",
        status: "paid",
        receiptNumber: "CSR-AUDITPAID01",
        paymentMethod: "BKASH",
        gatewayStatus: "VALID",
        validatedAt: new Date("2026-02-01T10:00:00.000Z"),
      },
      {
        appointment: new mongoose.Types.ObjectId(),
        patient: patientTwo.user.id,
        doctor: doctorA.doctor._id,
        amount: 900,
        tranId: "CS-AUDIT-FAIL-002",
        status: "failed",
        failureReason: "The payment was declined at the gateway.",
      },
    ]);

    const list = await request(app)
      .get("/api/admin/payments")
      .set(authHeaders(admin));
    expect(list.status).toBe(200);
    expect(list.body.meta.total).toBe(2);
    const rows = list.body.data as (PublicPayment & {
      patient: { name: string; email: string };
    })[];
    expect(rows).toHaveLength(2);
    const paidRow = rows.find((row) => row.id === paid._id.toString())!;
    expect(paidRow.tranId).toBe("CS-AUDIT-PAID-001");
    expect(paidRow.receiptNumber).toBe("CSR-AUDITPAID01");
    expect(paidRow.patient).toEqual({
      id: patientOne.user.id,
      name: "Rafiq Ahmed",
      email: "patient.one@example.com",
    });
    expect(paidRow.appointment.doctor.name).toBe("Dr. Ayesha Rahman");
    expect(paidRow).not.toHaveProperty("symptoms");

    const filtered = await request(app)
      .get("/api/admin/payments?status=failed")
      .set(authHeaders(admin));
    expect(filtered.body.meta.total).toBe(1);
    expect(filtered.body.data[0].id).toBe(failed._id.toString());

    const searched = await request(app)
      .get("/api/admin/payments?q=PAID-001")
      .set(authHeaders(admin));
    expect(searched.body.meta.total).toBe(1);
    expect(searched.body.data[0].id).toBe(paid._id.toString());

    // The existing audited payment endpoints can be reused by the admin UI.
    const detail = await request(app)
      .get(`/api/payments/${paid._id.toString()}`)
      .set(authHeaders(admin));
    expect(detail.status).toBe(200);
    expect(detail.body.data.patient.email).toBe("patient.one@example.com");

    const receipt = await request(app)
      .get(`/api/payments/${paid._id.toString()}/receipt`)
      .set(authHeaders(admin))
      .buffer(true)
      .parse(binaryParser);
    expect(receipt.status).toBe(200);
    expect(receipt.headers["content-type"]).toContain("application/pdf");
    expect((receipt.body as Buffer).subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect((receipt.body as Buffer).length).toBeGreaterThan(1000);

    const trail = await request(app)
      .get("/api/admin/audit-logs")
      .set(authHeaders(admin));
    expect(trail.status).toBe(200);
    expect(trail.body.meta.total).toBe(2);
    const logs = trail.body.data as AdminAuditLogEntry[];
    expect(logs.map((entry) => entry.action)).toEqual([
      "payment.receipt.downloaded",
      "payment.viewed",
    ]);
    for (const entry of logs) {
      expect(entry.actor?.email).toBe("admin@example.com");
      expect(entry.entityType).toBe("payment");
      expect(entry.entityId).toBe(paid._id.toString());
    }
    expect(logs[0]?.metadata.receiptNumber).toBe("CSR-AUDITPAID01");
  });
});
