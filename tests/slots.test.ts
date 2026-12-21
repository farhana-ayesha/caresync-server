import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { addDaysToDate, getDhakaDate } from "../src/lib/time.js";
import { SlotLock } from "../src/models/slot-lock.model.js";
import { Slot } from "../src/models/slot.model.js";
import { registerUser } from "./helpers/auth.js";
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
});

describe("Slot management access control (Challenge 3)", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const slotId = "64b7f1a2c3d4e5f6a7b8c9d0";
    const responses = await Promise.all([
      request(app).get("/api/slots"),
      request(app).post("/api/slots").send({}),
      request(app).patch(`/api/slots/${slotId}`).send({ consultationFee: 500 }),
      request(app).delete(`/api/slots/${slotId}`),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("UNAUTHORIZED");
    }
  });

  it("forbids patients from managing slots with 403", async () => {
    const patient = await createPatient(app, "patient@example.com");

    const list = await request(app)
      .get("/api/slots")
      .set(authHeaders(patient));
    expect(list.status).toBe(403);
    expect(list.body.code).toBe("FORBIDDEN");

    const create = await postSlot(app, patient);
    expect(create.status).toBe(403);
    expect(create.body.code).toBe("FORBIDDEN");

    // Even with a valid CSRF token, a patient cannot create a slot.
    expect(await Slot.countDocuments()).toBe(0);
  });

  it("forbids admins from managing operator slots with 403", async () => {
    const admin = await createAdminSession(app);

    const list = await request(app).get("/api/slots").set(authHeaders(admin));
    expect(list.status).toBe(403);
    expect(list.body.code).toBe("FORBIDDEN");

    const create = await postSlot(app, admin);
    expect(create.status).toBe(403);
    expect(create.body.code).toBe("FORBIDDEN");
  });

  it("requires an approved doctor profile", async () => {
    const noProfile = await registerUser(app, {
      name: "Dr. New Operator",
      email: "noprofile@example.com",
      password: "Password1",
      role: "operator",
    });

    const missing = await postSlot(app, noProfile);
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe("DOCTOR_PROFILE_NOT_FOUND");

    const pending = await createOperatorWithDoctor(app, {
      email: "pending@example.com",
      verificationStatus: "pending",
    });
    const pendingRes = await postSlot(app, pending.session);
    expect(pendingRes.status).toBe(403);
    expect(pendingRes.body.code).toBe("DOCTOR_NOT_APPROVED");

    const rejected = await createOperatorWithDoctor(app, {
      email: "rejected@example.com",
      verificationStatus: "rejected",
    });
    const rejectedRes = await postSlot(app, rejected.session);
    expect(rejectedRes.status).toBe(403);
    expect(rejectedRes.body.code).toBe("DOCTOR_NOT_APPROVED");

    expect(await Slot.countDocuments()).toBe(0);
  });
});

describe("POST /api/slots", () => {
  it("creates a slot and injects doctor and clinic details from the session", async () => {
    const otherDoctor = await createOperatorWithDoctor(app, {
      email: "other.doctor@example.com",
      name: "Dr. Other",
    });
    const date = futureDate(4);

    const res = await request(app)
      .post("/api/slots")
      .set(authHeaders(doctorA.session))
      .send({
        date,
        startTime: "09:00",
        endTime: "09:30",
        consultationFee: 900,
        mode: "online",
        // Attempts to spoof the owning doctor or clinic must be ignored.
        doctor: otherDoctor.doctor._id.toString(),
        doctorId: otherDoctor.doctor._id.toString(),
        doctorName: "Dr. Spoofed",
        clinicName: "Spoofed Clinic",
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      date,
      startTime: "09:00",
      endTime: "09:30",
      consultationFee: 900,
      mode: "online",
      status: "available",
      lockExpiresAt: null,
    });
    expect(res.body.data.id).toBeTypeOf("string");
    expect(res.body.data).not.toHaveProperty("lockToken");
    expect(res.body.data).not.toHaveProperty("heldBy");

    const saved = await Slot.findById(res.body.data.id);
    expect(saved).not.toBeNull();
    expect(saved!.doctor.toString()).toBe(doctorA.doctor._id.toString());
    expect(saved!.doctor.toString()).not.toBe(otherDoctor.doctor._id.toString());
    expect(saved!.status).toBe("available");
    const raw = saved!.toObject() as unknown as Record<string, unknown>;
    expect(raw.clinicName).toBeUndefined();
    expect(raw.doctorName).toBeUndefined();
    expect(await Slot.countDocuments()).toBe(1);
  });

  it("validates slot fields with clear field errors", async () => {
    const date = futureDate(2);

    const cases: Array<{ body: Record<string, unknown>; field: string }> = [
      {
        body: { date, startTime: "10:00", endTime: "09:30", consultationFee: 800, mode: "online" },
        field: "endTime",
      },
      {
        body: { date, startTime: "10:00", endTime: "10:00", consultationFee: 800, mode: "online" },
        field: "endTime",
      },
      {
        body: { date, startTime: "10:00", endTime: "10:30", consultationFee: 800, mode: "video" },
        field: "mode",
      },
      {
        body: { date, startTime: "10:00", endTime: "10:30", consultationFee: -50, mode: "online" },
        field: "consultationFee",
      },
      {
        body: { date: "2027-02-30", startTime: "10:00", endTime: "10:30", consultationFee: 800, mode: "online" },
        field: "date",
      },
      {
        body: { date, startTime: "9:00", endTime: "10:30", consultationFee: 800, mode: "online" },
        field: "startTime",
      },
      {
        body: { date, startTime: "24:00", endTime: "10:30", consultationFee: 800, mode: "online" },
        field: "startTime",
      },
      { body: {}, field: "date" },
    ];

    for (const testCase of cases) {
      const res = await request(app)
        .post("/api/slots")
        .set(authHeaders(doctorA.session))
        .send(testCase.body);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe("VALIDATION_ERROR");
      const fields = (res.body.errors as { field: string }[]).map((e) => e.field);
      expect(fields).toContain(testCase.field);
    }

    expect(await Slot.countDocuments()).toBe(0);
  });

  it("rejects slots scheduled in the past (Bangladesh time)", async () => {
    const yesterday = addDaysToDate(getDhakaDate(), -1);

    const pastDate = await postSlot(app, doctorA.session, { date: yesterday });
    expect(pastDate.status).toBe(400);
    expect(pastDate.body.code).toBe("SLOT_IN_PAST");

    const earlierToday = await postSlot(app, doctorA.session, {
      date: getDhakaDate(),
      startTime: "00:00",
      endTime: "00:30",
    });
    expect(earlierToday.status).toBe(400);
    expect(earlierToday.body.code).toBe("SLOT_IN_PAST");

    expect(await Slot.countDocuments()).toBe(0);
  });

  it("rejects overlapping and duplicate slots but allows adjacent ones", async () => {
    const date = futureDate(3);

    const first = await postSlot(app, doctorA.session, {
      date,
      startTime: "09:00",
      endTime: "09:30",
    });
    expect(first.status).toBe(201);

    // Starts inside the existing slot.
    const overlapStart = await postSlot(app, doctorA.session, {
      date,
      startTime: "09:15",
      endTime: "09:45",
    });
    expect(overlapStart.status).toBe(409);
    expect(overlapStart.body.code).toBe("SLOT_OVERLAP");
    expect(overlapStart.body.message).toContain("09:00–09:30");

    // Ends inside the existing slot.
    const overlapEnd = await postSlot(app, doctorA.session, {
      date,
      startTime: "08:45",
      endTime: "09:15",
    });
    expect(overlapEnd.status).toBe(409);
    expect(overlapEnd.body.code).toBe("SLOT_OVERLAP");

    // Encloses the existing slot.
    const encloses = await postSlot(app, doctorA.session, {
      date,
      startTime: "08:30",
      endTime: "10:00",
    });
    expect(encloses.status).toBe(409);

    // Exact duplicate start time.
    const duplicate = await postSlot(app, doctorA.session, {
      date,
      startTime: "09:00",
      endTime: "09:30",
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe("SLOT_OVERLAP");

    // Adjacent slots are allowed, and the same operator can add an earlier one.
    const after = await postSlot(app, doctorA.session, {
      date,
      startTime: "09:30",
      endTime: "10:00",
    });
    expect(after.status).toBe(201);

    const before = await postSlot(app, doctorA.session, {
      date,
      startTime: "08:30",
      endTime: "09:00",
    });
    expect(before.status).toBe(201);

    // Another doctor and another date are independent.
    const otherDoctorSameTime = await postSlot(app, doctorB.session, {
      date,
      startTime: "09:00",
      endTime: "09:30",
    });
    expect(otherDoctorSameTime.status).toBe(201);

    const sameDoctorOtherDate = await postSlot(app, doctorA.session, {
      date: futureDate(4),
      startTime: "09:00",
      endTime: "09:30",
    });
    expect(sameDoctorOtherDate.status).toBe(201);

    expect(await Slot.countDocuments()).toBe(5);
    expect(await SlotLock.countDocuments()).toBe(0);
  });

  it("prevents double-booking of the same time when two overlapping slots are created concurrently", async () => {
    const date = futureDate(5);

    const [first, second] = await Promise.all([
      postSlot(app, doctorA.session, {
        date,
        startTime: "10:00",
        endTime: "10:30",
      }),
      postSlot(app, doctorA.session, {
        date,
        startTime: "10:15",
        endTime: "10:45",
      }),
    ]);

    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([201, 409]);
    const rejected = first.status === 409 ? first : second;
    expect(["SLOT_OVERLAP", "SLOT_SCHEDULE_BUSY"]).toContain(rejected.body.code);

    // Exactly one slot was stored, and no schedule lock leaked.
    expect(await Slot.countDocuments({ date })).toBe(1);
    expect(await SlotLock.countDocuments()).toBe(0);
  });

  it("returns SLOT_SCHEDULE_BUSY while a live lock exists and clears expired locks automatically", async () => {
    const date = futureDate(6);
    const lock = await SlotLock.create({
      doctor: doctorA.doctor._id,
      date,
      token: "someone-elses-lock",
      expiresAt: new Date(Date.now() + 30_000),
    });

    const busy = await postSlot(app, doctorA.session, { date });
    expect(busy.status).toBe(409);
    expect(busy.body.code).toBe("SLOT_SCHEDULE_BUSY");
    expect(await Slot.countDocuments({ date })).toBe(0);

    // Once the lock has expired, the next request clears it and succeeds.
    await SlotLock.updateOne(
      { _id: lock._id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );

    const created = await postSlot(app, doctorA.session, { date });
    expect(created.status).toBe(201);
    expect(await SlotLock.countDocuments()).toBe(0);
    expect(await Slot.countDocuments({ date })).toBe(1);
  });
});

describe("PATCH and DELETE /api/slots/:id", () => {
  it("lets the owner edit an available slot", async () => {
    const created = await postSlot(app, doctorA.session, {
      startTime: "09:00",
      endTime: "09:30",
    });
    const slotId = created.body.data.id as string;
    const newDate = futureDate(5);

    const res = await request(app)
      .patch(`/api/slots/${slotId}`)
      .set(authHeaders(doctorA.session))
      .send({
        date: newDate,
        startTime: "11:00",
        endTime: "11:45",
        consultationFee: 1200,
        mode: "online",
        // Still ignored on update.
        doctor: doctorB.doctor._id.toString(),
      });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: slotId,
      date: newDate,
      startTime: "11:00",
      endTime: "11:45",
      consultationFee: 1200,
      mode: "online",
      status: "available",
    });

    const saved = await Slot.findById(slotId);
    expect(saved!.doctor.toString()).toBe(doctorA.doctor._id.toString());
    expect(saved!.consultationFee).toBe(1200);
  });

  it("rejects edits that overlap another slot or have invalid times", async () => {
    const date = futureDate(3);
    await postSlot(app, doctorA.session, { date, startTime: "09:00", endTime: "09:30" });
    const second = await postSlot(app, doctorA.session, {
      date,
      startTime: "10:00",
      endTime: "10:30",
    });
    const slotId = second.body.data.id as string;

    const overlap = await request(app)
      .patch(`/api/slots/${slotId}`)
      .set(authHeaders(doctorA.session))
      .send({ startTime: "09:15", endTime: "09:45" });
    expect(overlap.status).toBe(409);
    expect(overlap.body.code).toBe("SLOT_OVERLAP");

    const invalid = await request(app)
      .patch(`/api/slots/${slotId}`)
      .set(authHeaders(doctorA.session))
      .send({ endTime: "09:00" });
    expect(invalid.status).toBe(400);
    expect(invalid.body.errors[0].field).toBe("endTime");

    const past = await request(app)
      .patch(`/api/slots/${slotId}`)
      .set(authHeaders(doctorA.session))
      .send({ date: addDaysToDate(getDhakaDate(), -1) });
    expect(past.status).toBe(400);
    expect(past.body.code).toBe("SLOT_IN_PAST");

    const empty = await request(app)
      .patch(`/api/slots/${slotId}`)
      .set(authHeaders(doctorA.session))
      .send({});
    expect(empty.status).toBe(400);

    // Unchanged fields are still valid when only the fee changes.
    const feeOnly = await request(app)
      .patch(`/api/slots/${slotId}`)
      .set(authHeaders(doctorA.session))
      .send({ consultationFee: 950 });
    expect(feeOnly.status).toBe(200);
    expect(feeOnly.body.data.consultationFee).toBe(950);
  });

  it("does not let an operator edit or delete another operator's slot", async () => {
    const created = await postSlot(app, doctorA.session);
    const slotId = created.body.data.id as string;

    const patch = await request(app)
      .patch(`/api/slots/${slotId}`)
      .set(authHeaders(doctorB.session))
      .send({ consultationFee: 100 });
    expect(patch.status).toBe(404);
    expect(patch.body.code).toBe("SLOT_NOT_FOUND");

    const remove = await request(app)
      .delete(`/api/slots/${slotId}`)
      .set(authHeaders(doctorB.session));
    expect(remove.status).toBe(404);
    expect(remove.body.code).toBe("SLOT_NOT_FOUND");

    expect(await Slot.findById(slotId)).not.toBeNull();
  });

  it("refuses to edit or delete booked and actively held slots", async () => {
    const created = await postSlot(app, doctorA.session);
    const slotId = created.body.data.id as string;

    await Slot.updateOne(
      { _id: slotId },
      { $set: { status: "held", lockExpiresAt: new Date(Date.now() + 60_000) } }
    );
    const editHeld = await request(app)
      .patch(`/api/slots/${slotId}`)
      .set(authHeaders(doctorA.session))
      .send({ consultationFee: 700 });
    expect(editHeld.status).toBe(409);
    expect(editHeld.body.code).toBe("SLOT_NOT_EDITABLE");

    const deleteHeld = await request(app)
      .delete(`/api/slots/${slotId}`)
      .set(authHeaders(doctorA.session));
    expect(deleteHeld.status).toBe(409);
    expect(deleteHeld.body.code).toBe("SLOT_NOT_DELETABLE");

    await Slot.updateOne(
      { _id: slotId },
      { $set: { status: "booked", lockExpiresAt: null } }
    );
    const editBooked = await request(app)
      .patch(`/api/slots/${slotId}`)
      .set(authHeaders(doctorA.session))
      .send({ consultationFee: 700 });
    expect(editBooked.status).toBe(409);
    expect(editBooked.body.code).toBe("SLOT_NOT_EDITABLE");

    const deleteBooked = await request(app)
      .delete(`/api/slots/${slotId}`)
      .set(authHeaders(doctorA.session));
    expect(deleteBooked.status).toBe(409);
    expect(deleteBooked.body.code).toBe("SLOT_NOT_DELETABLE");

    expect(await Slot.findById(slotId)).not.toBeNull();
  });

  it("deletes an available slot and returns 404 for unknown ids", async () => {
    const created = await postSlot(app, doctorA.session);
    const slotId = created.body.data.id as string;

    const res = await request(app)
      .delete(`/api/slots/${slotId}`)
      .set(authHeaders(doctorA.session));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ id: slotId });
    expect(await Slot.findById(slotId)).toBeNull();

    const again = await request(app)
      .delete(`/api/slots/${slotId}`)
      .set(authHeaders(doctorA.session));
    expect(again.status).toBe(404);
    expect(again.body.code).toBe("SLOT_NOT_FOUND");

    const invalidId = await request(app)
      .patch("/api/slots/not-an-id")
      .set(authHeaders(doctorA.session))
      .send({ consultationFee: 500 });
    expect(invalidId.status).toBe(404);
  });
});

describe("GET /api/slots (operator schedule)", () => {
  it("lists only the operator's own upcoming slots, sorted and paginated", async () => {
    const date = futureDate(3);
    await postSlot(app, doctorA.session, { date, startTime: "11:00", endTime: "11:30" });
    await postSlot(app, doctorA.session, { date, startTime: "09:00", endTime: "09:30" });
    await postSlot(app, doctorA.session, { date: futureDate(4), startTime: "10:00", endTime: "10:30" });
    await postSlot(app, doctorB.session, { date, startTime: "09:00", endTime: "09:30" });
    // A past slot for doctor A must be hidden by default.
    await Slot.create({
      doctor: doctorA.doctor._id,
      date: addDaysToDate(getDhakaDate(), -2),
      startTime: "09:00",
      endTime: "09:30",
      consultationFee: 800,
      mode: "in-person",
    });

    const res = await request(app)
      .get("/api/slots")
      .set(authHeaders(doctorA.session));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(3);
    expect(
      res.body.data.map((slot: { date: string; startTime: string }) => `${slot.date} ${slot.startTime}`)
    ).toEqual([
      `${date} 09:00`,
      `${date} 11:00`,
      `${futureDate(4)} 10:00`,
    ]);
    expect(res.body.data[0]).toMatchObject({
      status: "available",
      consultationFee: 800,
      mode: "in-person",
      lockExpiresAt: null,
    });
    expect(res.body.data[0]).not.toHaveProperty("lockToken");
    expect(res.body.meta).toMatchObject({ page: 1, limit: 20, total: 3, totalPages: 1 });

    const paginated = await request(app)
      .get("/api/slots?page=2&limit=2")
      .set(authHeaders(doctorA.session));
    expect(paginated.body.data).toHaveLength(1);
    expect(paginated.body.meta).toMatchObject({
      page: 2,
      limit: 2,
      total: 3,
      totalPages: 2,
      hasPrevPage: true,
      hasNextPage: false,
    });

    const byDate = await request(app)
      .get(`/api/slots?from=${date}&to=${date}`)
      .set(authHeaders(doctorA.session));
    expect(byDate.body.data).toHaveLength(2);

    await Slot.updateOne(
      { doctor: doctorA.doctor._id, date, startTime: "09:00" },
      { $set: { status: "booked" } }
    );
    const bookedOnly = await request(app)
      .get("/api/slots?status=booked")
      .set(authHeaders(doctorA.session));
    expect(bookedOnly.body.data).toHaveLength(1);
    expect(bookedOnly.body.data[0].status).toBe("booked");

    const badQuery = await request(app)
      .get(`/api/slots?from=${date}&to=${addDaysToDate(date, -1)}`)
      .set(authHeaders(doctorA.session));
    expect(badQuery.status).toBe(400);

    const badStatus = await request(app)
      .get("/api/slots?status=cancelled")
      .set(authHeaders(doctorA.session));
    expect(badStatus.status).toBe(400);
  });
});

describe("GET /api/doctors/:id/slots (public availability)", () => {
  it("lists only available upcoming slots for an approved doctor without internal fields", async () => {
    const date = futureDate(3);
    const free = await postSlot(app, doctorA.session, { date, startTime: "09:00", endTime: "09:30" });
    await postSlot(app, doctorA.session, { date, startTime: "10:00", endTime: "10:30", mode: "online" });
    await postSlot(app, doctorB.session, { date, startTime: "09:00", endTime: "09:30" });
    await Slot.create({
      doctor: doctorA.doctor._id,
      date: addDaysToDate(getDhakaDate(), -1),
      startTime: "09:00",
      endTime: "09:30",
      consultationFee: 800,
      mode: "in-person",
    });

    const slotId = free.body.data.id as string;
    const heldId = (await Slot.findOne({ doctor: doctorA.doctor._id, startTime: "10:00" }))!._id;
    await Slot.updateOne(
      { _id: heldId },
      { $set: { status: "held", lockExpiresAt: new Date(Date.now() + 60_000) } }
    );

    const res = await request(app).get(`/api/doctors/${doctorA.doctor._id.toString()}/slots`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toEqual({
      id: slotId,
      date,
      startTime: "09:00",
      endTime: "09:30",
      consultationFee: 800,
      mode: "in-person",
    });
    expect(res.body.data[0]).not.toHaveProperty("status");
    expect(res.body.data[0]).not.toHaveProperty("lockToken");
    expect(res.body.data[0]).not.toHaveProperty("heldBy");
  });

  it("supports from/to filtering and rejects invalid ranges", async () => {
    const day1 = futureDate(2);
    const day5 = futureDate(5);
    await postSlot(app, doctorA.session, { date: day1, startTime: "09:00", endTime: "09:30" });
    await postSlot(app, doctorA.session, { date: day5, startTime: "09:00", endTime: "09:30" });
    const base = `/api/doctors/${doctorA.doctor._id.toString()}/slots`;

    const range = await request(app).get(`${base}?from=${day1}&to=${day1}`);
    expect(range.status).toBe(200);
    expect(range.body.data).toHaveLength(1);
    expect(range.body.data[0].date).toBe(day1);

    const defaultWindow = await request(app).get(base);
    expect(defaultWindow.body.data.map((s: { date: string }) => s.date)).toEqual([day1, day5]);

    const inverted = await request(app).get(`${base}?from=${day5}&to=${day1}`);
    expect(inverted.status).toBe(400);
    expect(inverted.body.errors[0].field).toBe("to");

    const tooLong = await request(app).get(
      `${base}?from=${day1}&to=${addDaysToDate(day1, 90)}`
    );
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.errors[0].field).toBe("to");

    const tooLongOpenEnded = await request(app).get(
      `${base}?to=${addDaysToDate(getDhakaDate(), 200)}`
    );
    expect(tooLongOpenEnded.status).toBe(400);

    const badDate = await request(app).get(`${base}?from=2027-13-40`);
    expect(badDate.status).toBe(400);
  });

  it("hides slots of doctors who are not approved and returns 404 for unknown ids", async () => {
    const pending = await createOperatorWithDoctor(app, {
      email: "pending.doctor@example.com",
      verificationStatus: "pending",
    });
    await Slot.create({
      doctor: pending.doctor._id,
      date: futureDate(2),
      startTime: "09:00",
      endTime: "09:30",
      consultationFee: 600,
      mode: "online",
    });

    const pendingRes = await request(app).get(
      `/api/doctors/${pending.doctor._id.toString()}/slots`
    );
    expect(pendingRes.status).toBe(404);
    expect(pendingRes.body.code).toBe("DOCTOR_NOT_FOUND");

    const missing = await request(app).get(
      "/api/doctors/64b7f1a2c3d4e5f6a7b8c9d0/slots"
    );
    expect(missing.status).toBe(404);

    const invalid = await request(app).get("/api/doctors/not-an-id/slots");
    expect(invalid.status).toBe(404);
  });
});
