import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { Appointment } from "../src/models/appointment.model.js";
import { Doctor } from "../src/models/doctor.model.js";
import type { OperatorAnalytics } from "../src/types/analytics.js";
import { registerUser, type RegisteredUser } from "./helpers/auth.js";
import {
  authHeaders,
  createAdminSession,
  createOperatorWithDoctor,
  createPatient,
  postSlot,
  seedCatalog,
  type OperatorFixture,
} from "./helpers/booking.js";
import { setupTestDatabase } from "./helpers/test-db.js";

setupTestDatabase();

const app = createApp();

const SYMPTOMS = "Chest tightness and shortness of breath for two days";

let doctorA: OperatorFixture;
let doctorB: OperatorFixture;
let patient: RegisteredUser;

beforeEach(async () => {
  await seedCatalog();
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
  await Doctor.updateOne(
    { _id: doctorB.doctor._id },
    { $set: { ratingAverage: 3.24, ratingCount: 5 } }
  );
  patient = await createPatient(app, "patient.one@example.com", "Rafiq Ahmed");
});

function getAnalytics(session: { cookie: string; csrfToken: string } | null) {
  const req = request(app).get("/api/analytics/operator");
  if (session) req.set(authHeaders(session));
  return req;
}

/**
 * Creates a slot and books it through the real API, then sets the final
 * status/payment state directly so analytics can be checked in isolation.
 */
async function createAppointment(
  fixture: OperatorFixture,
  startTime: string,
  options: {
    fee: number;
    date: string;
    status: "pending" | "confirmed" | "in-progress" | "completed" | "cancelled";
    paymentStatus: "paid" | "unpaid";
  }
): Promise<void> {
  const slotRes = await postSlot(app, fixture.session, {
    startTime,
    endTime: `${String(Number(startTime.slice(0, 2)) + 1).padStart(2, "0")}:00`,
    consultationFee: options.fee,
  });
  expect(slotRes.status).toBe(201);

  const bookingRes = await request(app)
    .post("/api/appointments")
    .set(authHeaders(patient))
    .send({ slotId: slotRes.body.data.id, symptoms: SYMPTOMS });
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
}

describe("GET /api/analytics/operator (Challenge 1 & 3)", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const res = await getAnalytics(null);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHORIZED");
  });

  it("only allows operators with a doctor profile", async () => {
    const admin = await createAdminSession(app);
    const patientRes = await getAnalytics(patient);
    expect(patientRes.status).toBe(403);
    expect(patientRes.body.code).toBe("FORBIDDEN");

    const adminRes = await getAnalytics(admin);
    expect(adminRes.status).toBe(403);
    expect(adminRes.body.code).toBe("FORBIDDEN");

    const operatorWithoutProfile = await registerUser(app, {
      name: "Dr. New Operator",
      email: "operator.new@example.com",
      password: "Password1",
      role: "operator",
    });
    const missingRes = await getAnalytics(operatorWithoutProfile);
    expect(missingRes.status).toBe(404);
    expect(missingRes.body.code).toBe("DOCTOR_PROFILE_NOT_FOUND");
  });

  it("returns zero totals and doctor rating when there are no appointments", async () => {
    const res = await getAnalytics(doctorA.session);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      doctorId: doctorA.doctor._id.toString(),
      doctorName: "Dr. Ayesha Rahman",
      totalAppointments: 0,
      completedAppointments: 0,
      cancelledAppointments: 0,
      totalRevenue: 0,
      averageRating: 4.6,
      ratingCount: 8,
      monthlyVolume: [],
    });
  });

  it("aggregates revenue, monthly volume and ratings for the operator only", async () => {
    // Doctor A: two months of paid visits, one cancelled, one pending, one in progress.
    await createAppointment(doctorA, "09:00", {
      date: "2026-01-15",
      fee: 800,
      status: "confirmed",
      paymentStatus: "paid",
    });
    await createAppointment(doctorA, "10:00", {
      date: "2026-01-20",
      fee: 1000,
      status: "completed",
      paymentStatus: "paid",
    });
    await createAppointment(doctorA, "11:00", {
      date: "2026-02-05",
      fee: 500,
      status: "cancelled",
      paymentStatus: "unpaid",
    });
    await createAppointment(doctorA, "12:00", {
      date: "2026-02-10",
      fee: 600,
      status: "pending",
      paymentStatus: "unpaid",
    });
    await createAppointment(doctorA, "13:00", {
      date: "2026-03-01",
      fee: 700,
      status: "in-progress",
      paymentStatus: "paid",
    });

    // Doctor B's appointment must never leak into doctor A's analytics.
    await createAppointment(doctorB, "09:00", {
      date: "2026-01-11",
      fee: 2000,
      status: "completed",
      paymentStatus: "paid",
    });

    const res = await getAnalytics(doctorA.session);
    expect(res.status).toBe(200);

    const analytics = res.body.data as OperatorAnalytics;
    expect(analytics).toEqual({
      doctorId: doctorA.doctor._id.toString(),
      doctorName: "Dr. Ayesha Rahman",
      totalAppointments: 5,
      completedAppointments: 1,
      cancelledAppointments: 1,
      totalRevenue: 2500,
      averageRating: 4.6,
      ratingCount: 8,
      monthlyVolume: [
        { month: "2026-01", appointments: 2, completed: 1, cancelled: 0, revenue: 1800 },
        { month: "2026-02", appointments: 2, completed: 0, cancelled: 1, revenue: 0 },
        { month: "2026-03", appointments: 1, completed: 0, cancelled: 0, revenue: 700 },
      ],
    });

    const otherRes = await getAnalytics(doctorB.session);
    expect(otherRes.status).toBe(200);
    expect(otherRes.body.data).toEqual({
      doctorId: doctorB.doctor._id.toString(),
      doctorName: "Dr. Kamrul Hasan",
      totalAppointments: 1,
      completedAppointments: 1,
      cancelledAppointments: 0,
      totalRevenue: 2000,
      averageRating: 3.2,
      ratingCount: 5,
      monthlyVolume: [
        { month: "2026-01", appointments: 1, completed: 1, cancelled: 0, revenue: 2000 },
      ],
    });
  });
});
