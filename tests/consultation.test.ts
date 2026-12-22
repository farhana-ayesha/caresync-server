import request, { type Response as SupertestResponse } from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { Appointment } from "../src/models/appointment.model.js";
import { Slot } from "../src/models/slot.model.js";
import type { RegisteredUser } from "./helpers/auth.js";
import {
  authHeaders,
  createAdminSession,
  createOperatorWithDoctor,
  createPatient,
  postSlot,
  seedCatalog,
  type OperatorFixture,
  type SlotOverrides,
} from "./helpers/booking.js";
import { setupTestDatabase } from "./helpers/test-db.js";

setupTestDatabase();

const app = createApp();

const SYMPTOMS = "Chest tightness and shortness of breath for two days";
const NOTES =
  "Patient reports intermittent chest tightness after exertion. ECG reviewed and no acute changes seen. Advised lifestyle changes and follow-up in two weeks.";

let doctorA: OperatorFixture;
let doctorB: OperatorFixture;
let patientOne: RegisteredUser;
let patientTwo: RegisteredUser;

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

function binaryParser(
  res: SupertestResponse,
  callback: (error: Error | null, body: Buffer) => void
): void {
  const chunks: Buffer[] = [];
  res.on("data", (chunk: Buffer) => chunks.push(chunk));
  res.on("end", () => callback(null, Buffer.concat(chunks)));
}

/** Books a slot through the API. The appointment starts as pending/unpaid. */
async function createPendingAppointment(
  fixture: OperatorFixture = doctorA,
  patient: RegisteredUser = patientOne,
  slotOverrides: SlotOverrides = {}
): Promise<{ appointmentId: string; slotId: string }> {
  const slotRes = await postSlot(app, fixture.session, slotOverrides);
  if (slotRes.status !== 201) {
    throw new Error(`Slot creation failed: ${slotRes.status} ${JSON.stringify(slotRes.body)}`);
  }
  const slotId = slotRes.body.data.id as string;

  const bookingRes = await request(app)
    .post("/api/appointments")
    .set(authHeaders(patient))
    .send({ slotId, symptoms: SYMPTOMS });
  if (bookingRes.status !== 201) {
    throw new Error(`Booking failed: ${bookingRes.status} ${JSON.stringify(bookingRes.body)}`);
  }
  return { appointmentId: bookingRes.body.data.id as string, slotId };
}

/** Marks a pending appointment as paid/confirmed the same way payment does. */
async function confirmAppointment(appointmentId: string, slotId: string): Promise<void> {
  const appointment = await Appointment.findById(appointmentId);
  if (!appointment) throw new Error("Appointment not found");
  await Appointment.updateOne(
    { _id: appointmentId },
    {
      $set: {
        status: "confirmed",
        paymentStatus: "paid",
        holdExpiresAt: null,
      },
    }
  );
  await Slot.updateOne(
    { _id: slotId },
    {
      $set: {
        status: "booked",
        heldBy: appointment.patient,
        lockToken: null,
        lockExpiresAt: null,
      },
    }
  );
}

async function createConfirmedAppointment(
  fixture: OperatorFixture = doctorA,
  patient: RegisteredUser = patientOne,
  slotOverrides: SlotOverrides = {}
): Promise<string> {
  const { appointmentId, slotId } = await createPendingAppointment(
    fixture,
    patient,
    slotOverrides
  );
  await confirmAppointment(appointmentId, slotId);
  return appointmentId;
}

function markAttendance(
  session: { cookie: string; csrfToken: string },
  appointmentId: string,
  attendance: string
) {
  return request(app)
    .patch(`/api/appointments/${appointmentId}/attendance`)
    .set(authHeaders(session))
    .send({ attendance });
}

function startConsultation(
  session: { cookie: string; csrfToken: string },
  appointmentId: string
) {
  return request(app)
    .post(`/api/appointments/${appointmentId}/start`)
    .set(authHeaders(session))
    .send({});
}

function completeConsultation(
  session: { cookie: string; csrfToken: string },
  appointmentId: string,
  body: Record<string, unknown> = { consultationNotes: NOTES }
) {
  return request(app)
    .post(`/api/appointments/${appointmentId}/complete`)
    .set(authHeaders(session))
    .send(body);
}

function savePrescription(
  session: { cookie: string; csrfToken: string },
  appointmentId: string,
  body: Record<string, unknown>
) {
  return request(app)
    .put(`/api/appointments/${appointmentId}/prescription`)
    .set(authHeaders(session))
    .send(body);
}

const VALID_PRESCRIPTION = {
  medications: [
    {
      name: "Aspirin 75 mg",
      dosage: "1 tablet",
      frequency: "Once daily after lunch",
      duration: "30 days",
      instructions: "Take with water after food",
    },
    {
      name: "Atorvastatin 10 mg",
      dosage: "1 tablet",
      frequency: "Once daily at night",
      duration: "30 days",
    },
  ],
  advice: "Low-salt diet, 30 minutes of brisk walking daily, and a follow-up in two weeks.",
};

function getNotes(
  session: { cookie: string; csrfToken: string } | null,
  appointmentId: string
) {
  const req = request(app).get(`/api/appointments/${appointmentId}/notes`);
  if (session) req.set(authHeaders(session));
  return req;
}

function downloadNotes(
  session: { cookie: string; csrfToken: string } | null,
  appointmentId: string
) {
  const req = request(app).get(`/api/appointments/${appointmentId}/notes`);
  if (session) req.set(authHeaders(session));
  return req.buffer(true).parse(binaryParser);
}

describe("Consultation access control (Challenge 3)", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const appointmentId = await createConfirmedAppointment();

    const responses = await Promise.all([
      request(app)
        .patch(`/api/appointments/${appointmentId}/attendance`)
        .send({ attendance: "present" }),
      request(app).post(`/api/appointments/${appointmentId}/start`).send({}),
      request(app)
        .post(`/api/appointments/${appointmentId}/complete`)
        .send({ consultationNotes: NOTES }),
      request(app)
        .put(`/api/appointments/${appointmentId}/prescription`)
        .send(VALID_PRESCRIPTION),
      request(app).get(`/api/appointments/${appointmentId}/notes`),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("UNAUTHORIZED");
    }
  });

  it("forbids patients and admins from using operator queue actions", async () => {
    const appointmentId = await createConfirmedAppointment();
    const admin = await createAdminSession(app);

    for (const session of [patientOne, admin]) {
      const responses = await Promise.all([
        markAttendance(session, appointmentId, "present"),
        startConsultation(session, appointmentId),
        completeConsultation(session, appointmentId),
        savePrescription(session, appointmentId, VALID_PRESCRIPTION),
      ]);
      for (const res of responses) {
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("FORBIDDEN");
      }
    }

    const appointment = await Appointment.findById(appointmentId);
    expect(appointment?.status).toBe("confirmed");
    expect(appointment?.attendance).toBe("awaiting");
  });

  it("hides a doctor's appointments from other doctors and patients", async () => {
    const appointmentId = await createConfirmedAppointment();

    const otherDoctorAttendance = await markAttendance(
      doctorB.session,
      appointmentId,
      "present"
    );
    expect(otherDoctorAttendance.status).toBe(404);
    expect(otherDoctorAttendance.body.code).toBe("APPOINTMENT_NOT_FOUND");

    const otherDoctorStart = await startConsultation(doctorB.session, appointmentId);
    expect(otherDoctorStart.status).toBe(404);

    const otherDoctorPrescription = await savePrescription(
      doctorB.session,
      appointmentId,
      VALID_PRESCRIPTION
    );
    expect(otherDoctorPrescription.status).toBe(404);

    // The treating doctor completes the visit first so notes exist.
    await startConsultation(doctorA.session, appointmentId);
    await completeConsultation(doctorA.session, appointmentId);

    const otherDoctorNotes = await getNotes(doctorB.session, appointmentId);
    expect(otherDoctorNotes.status).toBe(404);
    expect(otherDoctorNotes.body.code).toBe("APPOINTMENT_NOT_FOUND");

    const otherPatientNotes = await getNotes(patientTwo, appointmentId);
    expect(otherPatientNotes.status).toBe(404);
    expect(otherPatientNotes.body.code).toBe("APPOINTMENT_NOT_FOUND");

    const adminNotes = await getNotes(await createAdminSession(app), appointmentId);
    expect(adminNotes.status).toBe(403);
    expect(adminNotes.body.code).toBe("FORBIDDEN");
  });
});

describe("Attendance and consultation progress", () => {
  it("does not allow queue actions on unpaid pending appointments", async () => {
    const { appointmentId } = await createPendingAppointment();

    const attendance = await markAttendance(doctorA.session, appointmentId, "present");
    expect(attendance.status).toBe(409);
    expect(attendance.body.code).toBe("APPOINTMENT_NOT_STARTABLE");

    const started = await startConsultation(doctorA.session, appointmentId);
    expect(started.status).toBe(409);
    expect(started.body.code).toBe("APPOINTMENT_NOT_STARTABLE");

    const completed = await completeConsultation(doctorA.session, appointmentId);
    expect(completed.status).toBe(409);
    expect(completed.body.code).toBe("APPOINTMENT_NOT_IN_PROGRESS");

    const prescribed = await savePrescription(
      doctorA.session,
      appointmentId,
      VALID_PRESCRIPTION
    );
    expect(prescribed.status).toBe(409);
    expect(prescribed.body.code).toBe("APPOINTMENT_NOT_IN_CONSULTATION");

    const stored = await Appointment.findById(appointmentId);
    expect(stored?.status).toBe("pending");
  });

  it("lets the doctor mark attendance present or no-show", async () => {
    const appointmentId = await createConfirmedAppointment();

    const invalid = await markAttendance(doctorA.session, appointmentId, "late");
    expect(invalid.status).toBe(400);
    expect(invalid.body.code).toBe("VALIDATION_ERROR");

    const present = await markAttendance(doctorA.session, appointmentId, "present");
    expect(present.status).toBe(200);
    expect(present.body.data.attendance).toBe("present");
    expect(typeof present.body.data.attendedAt).toBe("string");
    expect(present.body.data.patient.name).toBe("Rafiq Ahmed");

    const noShow = await markAttendance(doctorA.session, appointmentId, "no-show");
    expect(noShow.status).toBe(200);
    expect(noShow.body.data.attendance).toBe("no-show");
    expect(noShow.body.data.attendedAt).toBeNull();
  });

  it("follows confirmed -> in-progress -> completed exactly once", async () => {
    const appointmentId = await createConfirmedAppointment();

    // Cannot complete before starting.
    const tooEarly = await completeConsultation(doctorA.session, appointmentId);
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.code).toBe("APPOINTMENT_NOT_IN_PROGRESS");

    // Start marks the patient present and records the start time.
    const started = await startConsultation(doctorA.session, appointmentId);
    expect(started.status).toBe(200);
    expect(started.body.data.status).toBe("in-progress");
    expect(started.body.data.attendance).toBe("present");
    expect(typeof started.body.data.startedAt).toBe("string");
    expect(typeof started.body.data.attendedAt).toBe("string");
    expect(started.body.data.completedAt).toBeNull();

    const startedAgain = await startConsultation(doctorA.session, appointmentId);
    expect(startedAgain.status).toBe(409);
    expect(startedAgain.body.code).toBe("APPOINTMENT_ALREADY_IN_PROGRESS");

    // Notes are validated.
    const missingNotes = await completeConsultation(doctorA.session, appointmentId, {});
    expect(missingNotes.status).toBe(400);
    expect(missingNotes.body.code).toBe("VALIDATION_ERROR");
    expect(missingNotes.body.errors[0].field).toBe("consultationNotes");

    const shortNotes = await completeConsultation(doctorA.session, appointmentId, {
      consultationNotes: "Okay",
    });
    expect(shortNotes.status).toBe(400);
    expect(shortNotes.body.code).toBe("VALIDATION_ERROR");

    // Completion saves the notes and timestamps.
    const completed = await completeConsultation(doctorA.session, appointmentId);
    expect(completed.status).toBe(200);
    expect(completed.body.data.status).toBe("completed");
    expect(completed.body.data.consultationNotes).toBe(NOTES);
    expect(typeof completed.body.data.completedAt).toBe("string");
    expect(completed.body.data.prescription).toBeNull();
    expect(completed.body.data.patient.name).toBe("Rafiq Ahmed");

    // Completed visits cannot be completed or have attendance changed again.
    const completedAgain = await completeConsultation(doctorA.session, appointmentId);
    expect(completedAgain.status).toBe(409);
    expect(completedAgain.body.code).toBe("APPOINTMENT_ALREADY_COMPLETED");

    const attendanceAfter = await markAttendance(
      doctorA.session,
      appointmentId,
      "no-show"
    );
    expect(attendanceAfter.status).toBe(409);
    expect(attendanceAfter.body.code).toBe("APPOINTMENT_NOT_EDITABLE");

    // The patient sees the clinical record on their own appointment.
    const patientView = await request(app)
      .get(`/api/appointments/${appointmentId}`)
      .set(authHeaders(patientOne));
    expect(patientView.status).toBe(200);
    expect(patientView.body.data.status).toBe("completed");
    expect(patientView.body.data.consultationNotes).toBe(NOTES);
    expect(patientView.body.data.attendance).toBe("present");
    expect(patientView.body.data).not.toHaveProperty("patient");
  });

  it("rejects queue actions on a cancelled appointment", async () => {
    const { appointmentId } = await createPendingAppointment();
    const cancelled = await request(app)
      .post(`/api/appointments/${appointmentId}/cancel`)
      .set(authHeaders(patientOne))
      .send({});
    expect(cancelled.status).toBe(200);

    const attendance = await markAttendance(doctorA.session, appointmentId, "present");
    expect(attendance.status).toBe(409);
    expect(attendance.body.code).toBe("APPOINTMENT_NOT_EDITABLE");

    const started = await startConsultation(doctorA.session, appointmentId);
    expect(started.status).toBe(409);
    expect(started.body.code).toBe("APPOINTMENT_NOT_STARTABLE");
  });
});

describe("Digital prescription and downloadable consultation notes", () => {
  it("issues and revises a prescription during or after the consultation", async () => {
    const appointmentId = await createConfirmedAppointment();

    // Too early: the consultation has not started yet.
    const tooEarly = await savePrescription(
      doctorA.session,
      appointmentId,
      VALID_PRESCRIPTION
    );
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.code).toBe("APPOINTMENT_NOT_IN_CONSULTATION");

    await startConsultation(doctorA.session, appointmentId);

    // Validation: at least one medication with required fields.
    const empty = await savePrescription(doctorA.session, appointmentId, {
      medications: [],
    });
    expect(empty.status).toBe(400);
    expect(empty.body.code).toBe("VALIDATION_ERROR");

    const missingName = await savePrescription(doctorA.session, appointmentId, {
      medications: [
        { dosage: "1 tablet", frequency: "Once daily", duration: "5 days" },
      ],
    });
    expect(missingName.status).toBe(400);
    expect(missingName.body.errors[0].field).toBe("medications.0.name");

    const issued = await savePrescription(
      doctorA.session,
      appointmentId,
      VALID_PRESCRIPTION
    );
    expect(issued.status).toBe(200);
    expect(issued.body.data.prescription.medications).toEqual([
      {
        name: "Aspirin 75 mg",
        dosage: "1 tablet",
        frequency: "Once daily after lunch",
        duration: "30 days",
        instructions: "Take with water after food",
      },
      {
        name: "Atorvastatin 10 mg",
        dosage: "1 tablet",
        frequency: "Once daily at night",
        duration: "30 days",
        instructions: null,
      },
    ]);
    expect(issued.body.data.prescription.advice).toBe(VALID_PRESCRIPTION.advice);
    expect(typeof issued.body.data.prescription.issuedAt).toBe("string");

    // Complete the consultation, then revise the prescription afterwards.
    await completeConsultation(doctorA.session, appointmentId);
    const revised = await savePrescription(doctorA.session, appointmentId, {
      medications: [
        {
          name: "Aspirin 75 mg",
          dosage: "1 tablet",
          frequency: "Once daily after dinner",
          duration: "90 days",
        },
      ],
      advice: "Continue for three months and review in the clinic.",
    });
    expect(revised.status).toBe(200);
    expect(revised.body.data.status).toBe("completed");
    expect(revised.body.data.prescription.medications).toHaveLength(1);
    expect(revised.body.data.prescription.medications[0].frequency).toBe(
      "Once daily after dinner"
    );

    const patientView = await request(app)
      .get(`/api/appointments/${appointmentId}`)
      .set(authHeaders(patientOne));
    expect(patientView.status).toBe(200);
    expect(patientView.body.data.prescription.medications[0].name).toBe(
      "Aspirin 75 mg"
    );
  });

  it("returns 404 until notes or a prescription exist", async () => {
    const appointmentId = await createConfirmedAppointment();

    const res = await getNotes(doctorA.session, appointmentId);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("CONSULTATION_NOTES_NOT_FOUND");
  });

  it("lets the doctor and the patient download the consultation notes PDF", async () => {
    const appointmentId = await createConfirmedAppointment();
    await startConsultation(doctorA.session, appointmentId);
    await completeConsultation(doctorA.session, appointmentId);
    await savePrescription(doctorA.session, appointmentId, VALID_PRESCRIPTION);

    for (const session of [doctorA.session, patientOne]) {
      const res = await downloadNotes(session, appointmentId);
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toContain("application/pdf");
      expect(res.headers["content-disposition"]).toContain(
        `attachment; filename="caresync-consultation-notes-${appointmentId}.pdf"`
      );
      expect(Buffer.isBuffer(res.body)).toBe(true);
      const buffer = res.body as Buffer;
      expect(buffer.length).toBeGreaterThan(1000);
      expect(buffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    }

    // Notes become available for patients once a prescription exists, too.
    const second = await createConfirmedAppointment(doctorA, patientOne, {
      startTime: "11:00",
      endTime: "11:30",
    });
    await startConsultation(doctorA.session, second);
    expect((await getNotes(doctorA.session, second)).status).toBe(404);
    await savePrescription(doctorA.session, second, VALID_PRESCRIPTION);
    const pdf = await downloadNotes(patientOne, second);
    expect(pdf.status).toBe(200);
    expect(pdf.headers["content-type"]).toContain("application/pdf");
  });
});
