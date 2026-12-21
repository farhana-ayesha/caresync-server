import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { addDaysToDate, getDhakaDate } from "../src/lib/time.js";
import { Appointment } from "../src/models/appointment.model.js";
import { Slot } from "../src/models/slot.model.js";
import type { RegisteredUser } from "./helpers/auth.js";
import {
  authHeaders,
  createAdminSession,
  createOperatorWithDoctor,
  createPatient,
  futureDate,
  postSlot,
  seedCatalog,
  type OperatorFixture,
} from "./helpers/booking.js";
import { setupTestDatabase } from "./helpers/test-db.js";

setupTestDatabase();

const app = createApp();

let doctorA: OperatorFixture;
let doctorB: OperatorFixture;
let patientOne: RegisteredUser;
let patientTwo: RegisteredUser;

const SYMPTOMS = "Chest tightness and shortness of breath for two days";

beforeEach(async () => {
  await seedCatalog();
  doctorA = await createOperatorWithDoctor(app, {
    email: "doctor.a@example.com",
    name: "Dr. Ayesha Rahman",
  });
  doctorB = await createOperatorWithDoctor(app, {
    email: "doctor.b@example.com",
    name: "Dr. Kamrul Hasan",
  });
  patientOne = await createPatient(app, "patient.one@example.com", "Rafiq Ahmed");
  patientTwo = await createPatient(app, "patient.two@example.com", "Shamima Nasrin");
});

/** Adds 30 minutes to an HH:mm time string (wraps within the same day). */
function addMinutes(time: string, minutes: number): string {
  const [hours, mins] = time.split(":").map(Number);
  const total = ((hours ?? 0) * 60 + (mins ?? 0) + minutes) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

async function createSlot(
  fixture: OperatorFixture,
  overrides: Parameters<typeof postSlot>[2] = {}
): Promise<string> {
  const payload = {
    ...overrides,
    ...(overrides.startTime && !overrides.endTime
      ? { endTime: addMinutes(overrides.startTime, 30) }
      : {}),
  };
  const res = await postSlot(app, fixture.session, payload);
  if (res.status !== 201) {
    throw new Error(`Slot creation failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data.id as string;
}

function book(
  patient: { cookie: string; csrfToken: string },
  slotId: string,
  symptoms = SYMPTOMS
) {
  return request(app)
    .post("/api/appointments")
    .set(authHeaders(patient))
    .send({ slotId, symptoms });
}

describe("Appointment access control (Challenge 3)", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const id = "64b7f1a2c3d4e5f6a7b8c9d0";
    const responses = await Promise.all([
      request(app).post("/api/appointments").send({ slotId: id, symptoms: SYMPTOMS }),
      request(app).get("/api/appointments"),
      request(app).get(`/api/appointments/${id}`),
      request(app).post(`/api/appointments/${id}/cancel`),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("UNAUTHORIZED");
    }
  });

  it("only allows patients to book and cancel appointments", async () => {
    const slotId = await createSlot(doctorA);
    const admin = await createAdminSession(app);

    const operatorBook = await book(doctorA.session, slotId);
    expect(operatorBook.status).toBe(403);
    expect(operatorBook.body.code).toBe("FORBIDDEN");

    const adminBook = await book(admin, slotId);
    expect(adminBook.status).toBe(403);
    expect(adminBook.body.code).toBe("FORBIDDEN");

    // A valid patient booking still works, and operators/admins cannot cancel it.
    const booked = await book(patientOne, slotId);
    expect(booked.status).toBe(201);
    const appointmentId = booked.body.data.id as string;

    const operatorCancel = await request(app)
      .post(`/api/appointments/${appointmentId}/cancel`)
      .set(authHeaders(doctorA.session))
      .send({});
    expect(operatorCancel.status).toBe(403);
    expect(operatorCancel.body.code).toBe("FORBIDDEN");

    const adminCancel = await request(app)
      .post(`/api/appointments/${appointmentId}/cancel`)
      .set(authHeaders(admin))
      .send({});
    expect(adminCancel.status).toBe(403);
    expect(adminCancel.body.code).toBe("FORBIDDEN");

    expect(await Appointment.countDocuments()).toBe(1);
  });

  it("forbids admins from reading clinical appointments (no routine clinical access)", async () => {
    const slotId = await createSlot(doctorA);
    const booked = await book(patientOne, slotId);
    const appointmentId = booked.body.data.id as string;
    const admin = await createAdminSession(app);

    const list = await request(app)
      .get("/api/appointments")
      .set(authHeaders(admin));
    expect(list.status).toBe(403);
    expect(list.body.code).toBe("FORBIDDEN");

    const detail = await request(app)
      .get(`/api/appointments/${appointmentId}`)
      .set(authHeaders(admin));
    expect(detail.status).toBe(403);
    expect(detail.body.code).toBe("FORBIDDEN");
  });
});

describe("POST /api/appointments (booking)", () => {
  it("books an available slot for a patient and holds the slot until the payment window ends", async () => {
    const date = futureDate(3);
    const slotId = await createSlot(doctorA, {
      date,
      startTime: "09:00",
      endTime: "09:30",
      consultationFee: 950,
      mode: "online",
    });

    const before = Date.now();
    const res = await book(patientOne, slotId);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    const appointment = res.body.data;
    expect(appointment).toMatchObject({
      slotId,
      date,
      startTime: "09:00",
      endTime: "09:30",
      mode: "online",
      fee: 950,
      symptoms: SYMPTOMS,
      status: "pending",
      paymentStatus: "unpaid",
      cancellationReason: null,
      cancelledAt: null,
    });
    expect(appointment).not.toHaveProperty("slotLockToken");
    expect(appointment).not.toHaveProperty("patient");
    expect(appointment.doctor).toMatchObject({
      id: doctorA.doctor._id.toString(),
      name: "Dr. Ayesha Rahman",
      specialization: "Cardiology",
      clinicName: "CareSync Test Clinic",
      city: "Dhaka",
      area: "Dhanmondi",
    });
    expect(appointment.doctor.department).toMatchObject({
      name: "Cardiology",
      slug: "cardiology",
    });

    // Hold expires PAYMENT_HOLD_MINUTES (15 by default) after booking.
    const holdExpiresAt = Date.parse(appointment.holdExpiresAt);
    const expected = before + 15 * 60 * 1000;
    expect(Math.abs(holdExpiresAt - expected)).toBeLessThan(60_000);

    const slot = await Slot.findById(slotId);
    expect(slot!.status).toBe("held");
    expect(slot!.heldBy!.toString()).toBe(patientOne.user.id);
    expect(slot!.lockToken).toBeTruthy();
    expect(slot!.lockExpiresAt!.getTime()).toBe(holdExpiresAt);

    const stored = await Appointment.findById(appointment.id).select("+__v");
    expect(stored!.slotLockToken).toBe(slot!.lockToken);
    expect(stored!.status).toBe("pending");

    // The slot is no longer offered publicly while held.
    const publicSlots = await request(app).get(
      `/api/doctors/${doctorA.doctor._id.toString()}/slots?from=${date}&to=${date}`
    );
    expect(publicSlots.body.data).toHaveLength(0);

    // A second patient cannot take the held slot.
    const competing = await book(patientTwo, slotId);
    expect(competing.status).toBe(409);
    expect(competing.body.code).toBe("SLOT_HELD");
    expect(await Appointment.countDocuments()).toBe(1);
  });

  it("validates the request body and rejects unknown slots", async () => {
    const slotId = await createSlot(doctorA);

    const missingSymptoms = await request(app)
      .post("/api/appointments")
      .set(authHeaders(patientOne))
      .send({ slotId });
    expect(missingSymptoms.status).toBe(400);
    expect(missingSymptoms.body.code).toBe("VALIDATION_ERROR");
    expect(missingSymptoms.body.errors[0].field).toBe("symptoms");

    const shortSymptoms = await book(patientOne, slotId, "pain");
    expect(shortSymptoms.status).toBe(400);
    expect(shortSymptoms.body.errors[0].field).toBe("symptoms");

    const badSlot = await book(patientOne, "not-a-slot-id");
    expect(badSlot.status).toBe(400);
    expect(badSlot.body.errors[0].field).toBe("slotId");

    const unknownSlot = await book(patientOne, "64b7f1a2c3d4e5f6a7b8c9d0");
    expect(unknownSlot.status).toBe(404);
    expect(unknownSlot.body.code).toBe("SLOT_NOT_FOUND");

    expect(await Appointment.countDocuments()).toBe(0);
    // The untouched slot is still available for booking.
    const slot = await Slot.findById(slotId);
    expect(slot!.status).toBe("available");
  });

  it("rejects slots that are already in the past and leaves them unchanged", async () => {
    const pastSlot = await Slot.create({
      doctor: doctorA.doctor._id,
      date: addDaysToDate(getDhakaDate(), -1),
      startTime: "09:00",
      endTime: "09:30",
      consultationFee: 800,
      mode: "in-person",
      status: "available",
    });

    const res = await book(patientOne, pastSlot._id.toString());
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("SLOT_IN_PAST");
    expect(await Appointment.countDocuments()).toBe(0);

    const saved = await Slot.findById(pastSlot._id);
    expect(saved!.status).toBe("available");
    expect(saved!.heldBy).toBeNull();
  });

  it("rejects slots of doctors who are not approved", async () => {
    const pending = await createOperatorWithDoctor(app, {
      email: "pending.doctor@example.com",
      verificationStatus: "pending",
    });
    const slot = await Slot.create({
      doctor: pending.doctor._id,
      date: futureDate(2),
      startTime: "09:00",
      endTime: "09:30",
      consultationFee: 700,
      mode: "online",
      status: "available",
    });

    const res = await book(patientOne, slot._id.toString());
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("DOCTOR_NOT_AVAILABLE");
    expect(await Appointment.countDocuments()).toBe(0);
    expect((await Slot.findById(slot._id))!.status).toBe("available");
  });
});

describe("Slot collision & double-booking prevention (Challenge 2)", () => {
  it("lets exactly one of two concurrent patients book the same slot", async () => {
    const slotId = await createSlot(doctorA, {
      startTime: "11:00",
      endTime: "11:30",
    });

    const [first, second] = await Promise.all([
      book(patientOne, slotId),
      book(patientTwo, slotId),
    ]);

    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([201, 409]);

    const rejected = first.status === 409 ? first : second;
    expect(["SLOT_HELD", "SLOT_ALREADY_BOOKED"]).toContain(rejected.body.code);

    const winner = first.status === 201 ? first : second;
    const winnerId = winner.body.data.id as string;

    // Only one live appointment exists and the slot is held by the winner.
    expect(await Appointment.countDocuments({ slot: slotId })).toBe(1);
    const appointment = await Appointment.findById(winnerId);
    expect(appointment).not.toBeNull();
    const slot = await Slot.findById(slotId);
    expect(slot!.status).toBe("held");
    expect(slot!.heldBy!.toString()).toBe(appointment!.patient.toString());
    expect(slot!.lockToken).toBe(appointment!.slotLockToken);
  });

  it("rejects colliding appointments against an already confirmed booking", async () => {
    const slotId = await createSlot(doctorA);
    const booked = await book(patientOne, slotId);
    expect(booked.status).toBe(201);
    const appointmentId = booked.body.data.id as string;

    // Simulate a successful payment moving the booking to confirmed.
    await Appointment.updateOne(
      { _id: appointmentId },
      { $set: { status: "confirmed", paymentStatus: "paid", holdExpiresAt: null } }
    );
    await Slot.updateOne({ _id: slotId }, { $set: { status: "booked" } });

    const second = await book(patientTwo, slotId);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("SLOT_ALREADY_BOOKED");
    expect(second.body.success).toBe(false);
    expect(await Appointment.countDocuments({ slot: slotId })).toBe(1);

    // A different available slot is still bookable.
    const otherSlotId = await createSlot(doctorA, {
      startTime: "12:00",
      endTime: "12:30",
    });
    const other = await book(patientTwo, otherSlotId);
    expect(other.status).toBe(201);
  });

  it("rejects a booking whose time overlaps another live appointment for the same doctor", async () => {
    const date = futureDate(4);
    const firstSlotId = await createSlot(doctorA, {
      date,
      startTime: "09:00",
      endTime: "09:30",
    });
    const booked = await book(patientOne, firstSlotId);
    expect(booked.status).toBe(201);

    // Bypass the slot API to simulate a legacy overlapping slot.
    const overlappingSlot = await Slot.create({
      doctor: doctorA.doctor._id,
      date,
      startTime: "09:15",
      endTime: "09:45",
      consultationFee: 800,
      mode: "in-person",
      status: "available",
    });

    const res = await book(patientTwo, overlappingSlot._id.toString());
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("SLOT_OVERLAP");
    expect(await Appointment.countDocuments()).toBe(1);

    // The transaction rolled back the temporary hold on the overlapping slot.
    const saved = await Slot.findById(overlappingSlot._id);
    expect(saved!.status).toBe("available");
    expect(saved!.heldBy).toBeNull();
  });

  it("enforces one live appointment per slot at the database level via a partial unique index", async () => {
    const indexes = await Appointment.collection.indexes();
    const slotIndex = indexes.find(
      (index) => index.key && (index.key as Record<string, unknown>).slot === 1 && index.unique
    );
    expect(slotIndex).toBeDefined();
    expect(slotIndex!.partialFilterExpression).toEqual({
      status: { $in: ["pending", "confirmed", "in-progress", "completed"] },
    });

    const slotId = await createSlot(doctorA);
    const booked = await book(patientOne, slotId);
    expect(booked.status).toBe(201);
    const slot = await Slot.findById(slotId);

    // Inserting a second live appointment for the same slot directly is rejected.
    await expect(
      Appointment.create({
        patient: patientTwo.user.id,
        doctor: doctorA.doctor._id,
        slot: slot!._id,
        date: slot!.date,
        startTime: slot!.startTime,
        endTime: slot!.endTime,
        mode: slot!.mode,
        fee: slot!.consultationFee,
        symptoms: SYMPTOMS,
        status: "pending",
        paymentStatus: "unpaid",
      })
    ).rejects.toMatchObject({ code: 11000 });

    // A cancelled appointment does not block the slot (it is excluded by the index).
    // Cancel through the API so the held slot is released as well.
    const cancelled = await request(app)
      .post(`/api/appointments/${booked.body.data.id}/cancel`)
      .set(authHeaders(patientOne))
      .send({});
    expect(cancelled.status).toBe(200);
    const rebooked = await book(patientTwo, slotId);
    expect(rebooked.status).toBe(201);
    expect(await Appointment.countDocuments({ slot: slotId })).toBe(2);
    expect(await Appointment.countDocuments({ slot: slotId, status: { $ne: "cancelled" } })).toBe(1);
  });
});

describe("Hold expiry and cancellation", () => {
  it("releases the slot and marks the appointment cancelled when the payment hold expires", async () => {
    const date = futureDate(3);
    const slotId = await createSlot(doctorA, { date });
    const booked = await book(patientOne, slotId);
    expect(booked.status).toBe(201);
    const appointmentId = booked.body.data.id as string;

    // Fast-forward past the payment window.
    const past = new Date(Date.now() - 60_000);
    await Appointment.updateOne(
      { _id: appointmentId },
      { $set: { holdExpiresAt: past } }
    );
    await Slot.updateOne({ _id: slotId }, { $set: { lockExpiresAt: past } });

    // The public slot list runs the cleanup and offers the slot again.
    const publicSlots = await request(app).get(
      `/api/doctors/${doctorA.doctor._id.toString()}/slots?from=${date}&to=${date}`
    );
    expect(publicSlots.status).toBe(200);
    expect(publicSlots.body.data.map((slot: { id: string }) => slot.id)).toEqual([slotId]);

    const expired = await Appointment.findById(appointmentId);
    expect(expired!.status).toBe("cancelled");
    expect(expired!.cancellationReason).toBe("hold_expired");
    expect(expired!.cancelledAt).toBeInstanceOf(Date);

    const releasedSlot = await Slot.findById(slotId);
    expect(releasedSlot!.status).toBe("available");
    expect(releasedSlot!.heldBy).toBeNull();
    expect(releasedSlot!.lockToken).toBeNull();
    expect(releasedSlot!.lockExpiresAt).toBeNull();

    // Another patient can now book the released slot.
    const rebooked = await book(patientTwo, slotId);
    expect(rebooked.status).toBe(201);
    expect(rebooked.body.data.status).toBe("pending");
    expect((await Slot.findById(slotId))!.heldBy!.toString()).toBe(patientTwo.user.id);
  });

  it("lets a patient cancel their own pending appointment and releases the slot immediately", async () => {
    const slotId = await createSlot(doctorA);
    const booked = await book(patientOne, slotId);
    const appointmentId = booked.body.data.id as string;

    const cancelled = await request(app)
      .post(`/api/appointments/${appointmentId}/cancel`)
      .set(authHeaders(patientOne))
      .send({});

    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data).toMatchObject({
      id: appointmentId,
      status: "cancelled",
      cancellationReason: "user_cancelled",
      paymentStatus: "unpaid",
      holdExpiresAt: null,
    });
    expect(cancelled.body.data.cancelledAt).toBeTruthy();

    const slot = await Slot.findById(slotId);
    expect(slot!.status).toBe("available");
    expect(slot!.heldBy).toBeNull();
    expect(slot!.lockToken).toBeNull();
    expect(slot!.lockExpiresAt).toBeNull();

    // Cancelling the same appointment again is a clean conflict.
    const again = await request(app)
      .post(`/api/appointments/${appointmentId}/cancel`)
      .set(authHeaders(patientOne))
      .send({});
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("APPOINTMENT_ALREADY_CANCELLED");

    // The released slot can be booked again by someone else.
    const rebooked = await book(patientTwo, slotId);
    expect(rebooked.status).toBe(201);
    expect((await Slot.findById(slotId))!.status).toBe("held");
  });

  it("does not let a patient cancel someone else's appointment or a confirmed one", async () => {
    const slotId = await createSlot(doctorA);
    const booked = await book(patientOne, slotId);
    const appointmentId = booked.body.data.id as string;

    const notOwner = await request(app)
      .post(`/api/appointments/${appointmentId}/cancel`)
      .set(authHeaders(patientTwo))
      .send({});
    expect(notOwner.status).toBe(404);
    expect(notOwner.body.code).toBe("APPOINTMENT_NOT_FOUND");
    expect((await Appointment.findById(appointmentId))!.status).toBe("pending");

    await Appointment.updateOne(
      { _id: appointmentId },
      { $set: { status: "confirmed", paymentStatus: "paid", holdExpiresAt: null } }
    );
    await Slot.updateOne({ _id: slotId }, { $set: { status: "booked" } });

    const confirmed = await request(app)
      .post(`/api/appointments/${appointmentId}/cancel`)
      .set(authHeaders(patientOne))
      .send({});
    expect(confirmed.status).toBe(409);
    expect(confirmed.body.code).toBe("APPOINTMENT_NOT_CANCELLABLE");
    expect((await Appointment.findById(appointmentId))!.status).toBe("confirmed");
    expect((await Slot.findById(slotId))!.status).toBe("booked");

    const unknown = await request(app)
      .post("/api/appointments/64b7f1a2c3d4e5f6a7b8c9d0/cancel")
      .set(authHeaders(patientOne))
      .send({});
    expect(unknown.status).toBe(404);

    const invalid = await request(app)
      .post("/api/appointments/not-an-id/cancel")
      .set(authHeaders(patientOne))
      .send({});
    expect(invalid.status).toBe(404);
  });
});

describe("Listing and viewing appointments", () => {
  it("returns a patient's own appointments with scope, status, sorting and pagination", async () => {
    // Patient one: one appointment on each of several days/states.
    const day2 = futureDate(2);
    const day4 = futureDate(4);
    const day5 = futureDate(5);
    const day6 = futureDate(6);

    const completedSlot = await createSlot(doctorA, { date: day2, startTime: "09:00" });
    const cancelledSlot = await createSlot(doctorA, { date: day4, startTime: "09:00" });
    const confirmedSlot = await createSlot(doctorA, { date: day5, startTime: "09:00" });
    const pendingSlot = await createSlot(doctorB, { date: day6, startTime: "09:00" });

    const completed = await book(patientOne, completedSlot);
    const cancelled = await book(patientOne, cancelledSlot);
    const confirmed = await book(patientOne, confirmedSlot);
    const pending = await book(patientOne, pendingSlot);
    expect([completed, cancelled, confirmed, pending].map((r) => r.status)).toEqual([
      201, 201, 201, 201,
    ]);

    await Appointment.updateOne(
      { _id: completed.body.data.id },
      {
        $set: {
          status: "completed",
          paymentStatus: "paid",
          holdExpiresAt: null,
        },
      }
    );
    await Appointment.updateOne(
      { _id: cancelled.body.data.id },
      {
        $set: {
          status: "cancelled",
          cancellationReason: "user_cancelled",
          cancelledAt: new Date(),
          holdExpiresAt: null,
        },
      }
    );
    await Appointment.updateOne(
      { _id: confirmed.body.data.id },
      { $set: { status: "confirmed", paymentStatus: "paid", holdExpiresAt: null } }
    );

    // Patient two has one separate appointment that patient one must not see.
    const otherSlot = await createSlot(doctorA, { date: futureDate(3), startTime: "10:00" });
    const otherBooked = await book(patientTwo, otherSlot);
    expect(otherBooked.status).toBe(201);

    const all = await request(app)
      .get("/api/appointments")
      .set(authHeaders(patientOne));
    expect(all.status).toBe(200);
    expect(all.body.data).toHaveLength(4);
    // Default order: newest slot date first.
    expect(
      all.body.data.map((item: { date: string }) => item.date)
    ).toEqual([day6, day5, day4, day2]);
    expect(all.body.data.every((item: Record<string, unknown>) => !("patient" in item))).toBe(true);
    expect(all.body.data[0].doctor.name).toBe("Dr. Kamrul Hasan");
    expect(all.body.meta).toMatchObject({ page: 1, limit: 20, total: 4, totalPages: 1 });

    const upcoming = await request(app)
      .get("/api/appointments?scope=upcoming")
      .set(authHeaders(patientOne));
    expect(upcoming.status).toBe(200);
    expect(
      upcoming.body.data.map((item: { date: string; status: string }) => `${item.date}:${item.status}`)
    ).toEqual([`${day5}:confirmed`, `${day6}:pending`]);

    const past = await request(app)
      .get("/api/appointments?scope=past")
      .set(authHeaders(patientOne));
    expect(
      past.body.data.map((item: { date: string; status: string }) => `${item.date}:${item.status}`)
    ).toEqual([`${day4}:cancelled`, `${day2}:completed`]);

    const cancelledOnly = await request(app)
      .get("/api/appointments?status=cancelled")
      .set(authHeaders(patientOne));
    expect(cancelledOnly.body.data).toHaveLength(1);
    expect(cancelledOnly.body.data[0].cancellationReason).toBe("user_cancelled");

    const paginated = await request(app)
      .get("/api/appointments?limit=3&page=2")
      .set(authHeaders(patientOne));
    expect(paginated.body.data).toHaveLength(1);
    expect(paginated.body.meta).toEqual({
      page: 2,
      limit: 3,
      total: 4,
      totalPages: 2,
      hasNextPage: false,
      hasPrevPage: true,
    });

    const patientTwoList = await request(app)
      .get("/api/appointments")
      .set(authHeaders(patientTwo));
    expect(patientTwoList.body.data).toHaveLength(1);
    expect(patientTwoList.body.data[0].id).toBe(otherBooked.body.data.id);

    const badScope = await request(app)
      .get("/api/appointments?scope=everything")
      .set(authHeaders(patientOne));
    expect(badScope.status).toBe(400);

    const badStatus = await request(app)
      .get("/api/appointments?status=paid")
      .set(authHeaders(patientOne));
    expect(badStatus.status).toBe(400);
  });

  it("shows operators their own doctor's bookings with patient details and hides others", async () => {
    const slotId = await createSlot(doctorA, { startTime: "14:00" });
    const booked = await book(patientOne, slotId);
    expect(booked.status).toBe(201);
    const appointmentId = booked.body.data.id as string;

    const doctorAList = await request(app)
      .get("/api/appointments")
      .set(authHeaders(doctorA.session));
    expect(doctorAList.status).toBe(200);
    expect(doctorAList.body.data).toHaveLength(1);
    expect(doctorAList.body.data[0].id).toBe(appointmentId);
    expect(doctorAList.body.data[0].patient).toEqual({
      id: patientOne.user.id,
      name: "Rafiq Ahmed",
      email: "patient.one@example.com",
      phone: null,
      profileImage: null,
    });
    expect(doctorAList.body.data[0].symptoms).toBe(SYMPTOMS);

    const doctorBList = await request(app)
      .get("/api/appointments")
      .set(authHeaders(doctorB.session));
    expect(doctorBList.status).toBe(200);
    expect(doctorBList.body.data).toHaveLength(0);

    const ownDetail = await request(app)
      .get(`/api/appointments/${appointmentId}`)
      .set(authHeaders(doctorA.session));
    expect(ownDetail.status).toBe(200);
    expect(ownDetail.body.data.patient.name).toBe("Rafiq Ahmed");

    const otherDoctorDetail = await request(app)
      .get(`/api/appointments/${appointmentId}`)
      .set(authHeaders(doctorB.session));
    expect(otherDoctorDetail.status).toBe(404);
    expect(otherDoctorDetail.body.code).toBe("APPOINTMENT_NOT_FOUND");

    const patientDetail = await request(app)
      .get(`/api/appointments/${appointmentId}`)
      .set(authHeaders(patientOne));
    expect(patientDetail.status).toBe(200);
    expect(patientDetail.body.data.id).toBe(appointmentId);
    expect(patientDetail.body.data).not.toHaveProperty("patient");

    const otherPatientDetail = await request(app)
      .get(`/api/appointments/${appointmentId}`)
      .set(authHeaders(patientTwo));
    expect(otherPatientDetail.status).toBe(404);

    const badId = await request(app)
      .get("/api/appointments/not-an-id")
      .set(authHeaders(patientOne));
    expect(badId.status).toBe(404);
  });
});
