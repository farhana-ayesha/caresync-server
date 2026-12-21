import type { Express } from "express";
import request from "supertest";
import { hashPassword } from "../../src/lib/password.js";
import { addDaysToDate, getDhakaDate } from "../../src/lib/time.js";
import {
  Doctor,
  type DoctorDocument,
  type VerificationStatus,
} from "../../src/models/doctor.model.js";
import { Department } from "../../src/models/department.model.js";
import { User } from "../../src/models/user.model.js";
import { seedDepartments } from "../../src/services/seed.service.js";
import { extractCookie, registerUser, type RegisteredUser } from "./auth.js";

export interface AuthSession {
  cookie: string;
  csrfToken: string;
}

/** Seeds the default departments. Call from beforeEach (collections are wiped after each test). */
export async function seedCatalog(): Promise<void> {
  await seedDepartments();
}

export function authHeaders(session: { cookie: string; csrfToken: string }) {
  return {
    Cookie: session.cookie,
    "X-CSRF-Token": session.csrfToken,
  };
}

/** Returns a YYYY-MM-DD date `days` from today in Bangladesh time. */
export function futureDate(days = 3): string {
  return addDaysToDate(getDhakaDate(), days);
}

export interface OperatorFixture {
  session: RegisteredUser;
  doctor: DoctorDocument;
}

export interface OperatorOptions {
  email: string;
  name?: string;
  verificationStatus?: VerificationStatus;
  departmentSlug?: string;
  consultationFee?: number;
}

/** Registers an operator through the API and creates their doctor profile. */
export async function createOperatorWithDoctor(
  app: Express,
  options: OperatorOptions
): Promise<OperatorFixture> {
  const name = options.name ?? "Dr. Test Operator";
  const session = await registerUser(app, {
    name,
    email: options.email,
    password: "Password1",
    role: "operator",
  });

  const department = await Department.findOne({
    slug: options.departmentSlug ?? "cardiology",
  });
  if (!department) throw new Error("Departments were not seeded");

  const verificationStatus = options.verificationStatus ?? "approved";
  const doctor = await Doctor.create({
    user: session.user.id,
    doctorName: name,
    department: department._id,
    specialization: "Cardiology",
    qualifications: "MBBS, FCPS (Cardiology)",
    experienceYears: 12,
    licenseNumber: "BMDC-20001",
    clinicName: "CareSync Test Clinic",
    clinicAddress: "House 12, Road 5, Dhanmondi",
    city: "Dhaka",
    area: "Dhanmondi",
    consultationFee: options.consultationFee ?? 800,
    ratingAverage: 4.6,
    ratingCount: 8,
    verificationStatus,
    verifiedBadge: verificationStatus === "approved",
  });

  return { session, doctor };
}

/** Creates a patient account through the real registration endpoint. */
export async function createPatient(
  app: Express,
  email: string,
  name = "Test Patient"
): Promise<RegisteredUser> {
  return registerUser(app, { name, email, password: "Password1", role: "user" });
}

/** Creates an admin user directly in the database and logs in via the API. */
export async function createAdminSession(app: Express): Promise<AuthSession> {
  const password = "AdminPass1";
  await User.create({
    name: "Test Admin",
    email: "admin@example.com",
    role: "admin",
    provider: "credentials",
    passwordHash: await hashPassword(password),
  });

  const res = await request(app)
    .post("/api/auth/login")
    .send({ email: "admin@example.com", password });

  return {
    cookie: extractCookie(res),
    csrfToken: res.body.data.csrfToken as string,
  };
}

export interface SlotOverrides {
  date?: string;
  startTime?: string;
  endTime?: string;
  consultationFee?: number;
  mode?: "in-person" | "online";
}

/** Creates a slot through the operator API and returns the supertest response. */
export function postSlot(
  app: Express,
  session: AuthSession,
  overrides: SlotOverrides = {}
) {
  return request(app)
    .post("/api/slots")
    .set(authHeaders(session))
    .send({
      date: futureDate(3),
      startTime: "09:00",
      endTime: "09:30",
      consultationFee: 800,
      mode: "in-person",
      ...overrides,
    });
}
