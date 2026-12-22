import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import {
  AppError,
  buildPaginationMeta,
  sendSuccess,
} from "../lib/api-response.js";
import {
  APPOINTMENT_POPULATE,
  toPublicAppointment,
} from "../lib/appointments.js";
import {
  getDoctorForUser,
  requireApprovedDoctor,
} from "../lib/doctor-access.js";
import { emptyToUndefined, paginationQuerySchema } from "../lib/query.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import {
  APPOINTMENT_STATUSES,
  Appointment,
  type AppointmentStatus,
} from "../models/appointment.model.js";
import {
  bookSlot,
  cancelPendingAppointment,
  expireStaleAppointments,
} from "../services/appointment.service.js";
import { buildConsultationNotesPdf } from "../services/consultation-notes.service.js";
import {
  completeConsultation,
  issuePrescription,
  markAttendance,
  startConsultation,
} from "../services/consultation.service.js";

export const appointmentsRouter = Router();

appointmentsRouter.use(requireAuth);

const createAppointmentSchema = z.object({
  slotId: z
    .string({ error: "Slot is required" })
    .trim()
    .refine((value) => mongoose.isValidObjectId(value), "Invalid slot id"),
  symptoms: z
    .string({ error: "Please describe your symptoms" })
    .trim()
    .min(5, "Please describe your symptoms in at least 5 characters")
    .max(1000, "Symptoms must be at most 1000 characters"),
});

const listAppointmentsQuerySchema = paginationQuerySchema.extend({
  scope: z.preprocess(
    emptyToUndefined,
    z
      .enum(["all", "upcoming", "past"], { error: "Unknown appointment scope" })
      .default("all")
  ),
  status: z.preprocess(
    emptyToUndefined,
    z.enum(APPOINTMENT_STATUSES, { error: "Unknown appointment status" }).optional()
  ),
});

const attendanceSchema = z.object({
  attendance: z.enum(["present", "no-show"], {
    error: "Attendance must be present or no-show",
  }),
});

const completeAppointmentSchema = z.object({
  consultationNotes: z
    .string({ error: "Please write consultation notes" })
    .trim()
    .min(5, "Consultation notes must be at least 5 characters")
    .max(4000, "Consultation notes must be at most 4000 characters"),
});

const prescriptionMedicationSchema = z.object({
  name: z
    .string({ error: "Medicine name is required" })
    .trim()
    .min(2, "Medicine name is too short")
    .max(100, "Medicine name is too long"),
  dosage: z
    .string({ error: "Dosage is required" })
    .trim()
    .min(1, "Dosage is required")
    .max(80, "Dosage is too long"),
  frequency: z
    .string({ error: "Frequency is required" })
    .trim()
    .min(1, "Frequency is required")
    .max(80, "Frequency is too long"),
  duration: z
    .string({ error: "Duration is required" })
    .trim()
    .min(1, "Duration is required")
    .max(80, "Duration is too long"),
  instructions: z
    .string()
    .trim()
    .max(200, "Instructions must be at most 200 characters")
    .optional(),
});

const prescriptionSchema = z.object({
  medications: z
    .array(prescriptionMedicationSchema, { error: "Medications are required" })
    .min(1, "Add at least one medication")
    .max(10, "A prescription can have at most 10 medications"),
  advice: z
    .string()
    .trim()
    .max(1000, "Advice must be at most 1000 characters")
    .optional(),
});

const UPCOMING_STATUSES: AppointmentStatus[] = [
  "pending",
  "confirmed",
  "in-progress",
];
const PAST_STATUSES: AppointmentStatus[] = ["completed", "cancelled"];

function parseAppointmentId(value: unknown): string {
  if (typeof value !== "string" || !mongoose.isValidObjectId(value)) {
    throw new AppError(404, "Appointment not found", "APPOINTMENT_NOT_FOUND");
  }
  return value;
}

function forbidAdminClinicalAccess(): never {
  throw new AppError(
    403,
    "Administrators do not have routine access to clinical appointments.",
    "FORBIDDEN"
  );
}

// POST /api/appointments — a patient books an available slot.
// The slot is held for PAYMENT_HOLD_MINUTES while the patient pays.
appointmentsRouter.post("/", requireRole("user"), async (req, res) => {
  const input = createAppointmentSchema.parse(req.body);
  const appointment = await bookSlot(req.auth!.userId, input.slotId, input.symptoms);

  return sendSuccess(res, {
    status: 201,
    message: "Appointment reserved. Complete payment before the hold expires to confirm it.",
    data: appointment,
  });
});

// GET /api/appointments — patients see their own bookings; operators see the
// bookings for their own doctor profile. Admins have no routine clinical access.
appointmentsRouter.get("/", async (req, res) => {
  const query = listAppointmentsQuerySchema.parse(req.query);
  const role = req.auth!.role;
  if (role === "admin") forbidAdminClinicalAccess();

  await expireStaleAppointments();

  let baseFilter: Record<string, unknown>;
  if (role === "operator") {
    const doctor = await getDoctorForUser(req.auth!.userId);
    baseFilter = { doctor: doctor._id };
  } else {
    baseFilter = { patient: req.auth!.userId };
  }

  const filter: Record<string, unknown> = { ...baseFilter };
  if (query.scope === "upcoming") {
    filter.status = { $in: UPCOMING_STATUSES };
  } else if (query.scope === "past") {
    filter.status = { $in: PAST_STATUSES };
  }
  if (query.status) filter.status = query.status;

  const upcomingOrder =
    query.scope === "upcoming" ||
    (query.status !== undefined && UPCOMING_STATUSES.includes(query.status));
  const sort: Record<string, 1 | -1> = upcomingOrder
    ? { date: 1, startTime: 1, _id: 1 }
    : { date: -1, startTime: -1, _id: 1 };

  const skip = (query.page - 1) * query.limit;
  const [appointments, total] = await Promise.all([
    Appointment.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(query.limit)
      .populate(APPOINTMENT_POPULATE),
    Appointment.countDocuments(filter),
  ]);

  const includePatient = role === "operator";

  return sendSuccess(res, {
    message: "Appointments fetched",
    data: appointments.map((appointment) =>
      toPublicAppointment(appointment, { includePatient })
    ),
    meta: buildPaginationMeta(query.page, query.limit, total),
  });
});

// GET /api/appointments/:id — one appointment belonging to the patient or
// to the treating doctor.
appointmentsRouter.get("/:id", async (req, res) => {
  const appointmentId = parseAppointmentId(req.params.id);
  const role = req.auth!.role;
  if (role === "admin") forbidAdminClinicalAccess();

  await expireStaleAppointments();

  let ownershipFilter: Record<string, unknown>;
  if (role === "operator") {
    const doctor = await getDoctorForUser(req.auth!.userId);
    ownershipFilter = { _id: appointmentId, doctor: doctor._id };
  } else {
    ownershipFilter = { _id: appointmentId, patient: req.auth!.userId };
  }

  const appointment = await Appointment.findOne(ownershipFilter).populate(
    APPOINTMENT_POPULATE
  );
  if (!appointment) {
    throw new AppError(404, "Appointment not found", "APPOINTMENT_NOT_FOUND");
  }

  return sendSuccess(res, {
    message: "Appointment fetched",
    data: toPublicAppointment(appointment, {
      includePatient: role === "operator",
    }),
  });
});

// PATCH /api/appointments/:id/attendance — the treating doctor marks whether
// the patient arrived for a confirmed or in-progress consultation.
appointmentsRouter.patch(
  "/:id/attendance",
  requireRole("operator"),
  async (req, res) => {
    const appointmentId = parseAppointmentId(req.params.id);
    const doctor = await requireApprovedDoctor(req.auth!.userId);
    const input = attendanceSchema.parse(req.body);
    const appointment = await markAttendance(
      doctor,
      appointmentId,
      input.attendance
    );

    return sendSuccess(res, {
      message: "Attendance updated",
      data: appointment,
    });
  }
);

// POST /api/appointments/:id/start — confirmed -> in-progress.
appointmentsRouter.post(
  "/:id/start",
  requireRole("operator"),
  async (req, res) => {
    const appointmentId = parseAppointmentId(req.params.id);
    const doctor = await requireApprovedDoctor(req.auth!.userId);
    const appointment = await startConsultation(doctor, appointmentId);

    return sendSuccess(res, {
      message: "Consultation started",
      data: appointment,
    });
  }
);

// POST /api/appointments/:id/complete — in-progress -> completed with notes.
appointmentsRouter.post(
  "/:id/complete",
  requireRole("operator"),
  async (req, res) => {
    const appointmentId = parseAppointmentId(req.params.id);
    const doctor = await requireApprovedDoctor(req.auth!.userId);
    const input = completeAppointmentSchema.parse(req.body);
    const appointment = await completeConsultation(
      doctor,
      appointmentId,
      input.consultationNotes
    );

    return sendSuccess(res, {
      message: "Consultation completed",
      data: appointment,
    });
  }
);

// PUT /api/appointments/:id/prescription — issue or revise the digital
// prescription during or after the consultation.
appointmentsRouter.put(
  "/:id/prescription",
  requireRole("operator"),
  async (req, res) => {
    const appointmentId = parseAppointmentId(req.params.id);
    const doctor = await requireApprovedDoctor(req.auth!.userId);
    const input = prescriptionSchema.parse(req.body);
    const appointment = await issuePrescription(doctor, appointmentId, input);

    return sendSuccess(res, {
      message: "Prescription saved",
      data: appointment,
    });
  }
);

// GET /api/appointments/:id/notes — downloadable PDF of the consultation
// notes and prescription. Available to the patient and the treating doctor.
appointmentsRouter.get("/:id/notes", async (req, res) => {
  const appointmentId = parseAppointmentId(req.params.id);
  const role = req.auth!.role;
  if (role === "admin") forbidAdminClinicalAccess();

  let ownershipFilter: Record<string, unknown>;
  if (role === "operator") {
    const doctor = await getDoctorForUser(req.auth!.userId);
    ownershipFilter = { _id: appointmentId, doctor: doctor._id };
  } else {
    ownershipFilter = { _id: appointmentId, patient: req.auth!.userId };
  }

  const appointment = await Appointment.findOne(ownershipFilter).populate(
    APPOINTMENT_POPULATE
  );
  if (!appointment) {
    throw new AppError(404, "Appointment not found", "APPOINTMENT_NOT_FOUND");
  }
  if (!appointment.consultationNotes && !appointment.prescription) {
    throw new AppError(
      404,
      "Consultation notes are not available yet.",
      "CONSULTATION_NOTES_NOT_FOUND"
    );
  }

  const publicAppointment = toPublicAppointment(appointment, {
    includePatient: role === "operator",
  });
  const pdf = await buildConsultationNotesPdf({
    appointment: publicAppointment,
    patientName: publicAppointment.patient?.name ?? req.user?.name ?? "Patient",
  });

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="caresync-consultation-notes-${appointmentId}.pdf"`
  );
  res.setHeader("Content-Length", String(pdf.length));
  return res.status(200).send(pdf);
});

// POST /api/appointments/:id/cancel — a patient cancels their own pending
// (unpaid) appointment. The held slot is released immediately.
appointmentsRouter.post(
  "/:id/cancel",
  requireRole("user"),
  async (req, res) => {
    const appointmentId = parseAppointmentId(req.params.id);
    const appointment = await cancelPendingAppointment(
      appointmentId,
      req.auth!.userId
    );

    return sendSuccess(res, {
      message: "Appointment cancelled and the slot has been released.",
      data: appointment,
    });
  }
);
