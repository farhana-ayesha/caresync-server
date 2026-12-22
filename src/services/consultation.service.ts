import { AppError } from "../lib/api-response.js";
import {
  APPOINTMENT_POPULATE,
  toPublicAppointment,
} from "../lib/appointments.js";
import {
  Appointment,
  type IPrescription,
  type IPrescriptionMedication,
} from "../models/appointment.model.js";
import type { DoctorDocument } from "../models/doctor.model.js";
import type { PublicAppointment } from "../types/appointment.js";
import { expireStaleAppointments } from "./appointment.service.js";

export type AttendanceInput = "present" | "no-show";

export interface PrescriptionInput {
  medications: Array<Omit<IPrescriptionMedication, "instructions"> & { instructions?: string }>;
  advice?: string;
}

/** Loads an appointment belonging to the treating doctor or throws 404. */
async function findOperatorAppointment(doctor: DoctorDocument, appointmentId: string) {
  const appointment = await Appointment.findOne({
    _id: appointmentId,
    doctor: doctor._id,
  });
  if (!appointment) {
    throw new AppError(404, "Appointment not found", "APPOINTMENT_NOT_FOUND");
  }
  return appointment;
}

/** Re-reads the appointment with doctor/patient details for the API shape. */
async function loadOperatorAppointment(
  appointmentId: string
): Promise<PublicAppointment> {
  const populated = await Appointment.findById(appointmentId).populate(
    APPOINTMENT_POPULATE
  );
  if (!populated) {
    throw new AppError(404, "Appointment not found", "APPOINTMENT_NOT_FOUND");
  }
  return toPublicAppointment(populated, { includePatient: true });
}

/**
 * Marks the patient as present or no-show. Only confirmed or in-progress
 * (i.e. paid) consultations can change attendance.
 */
export async function markAttendance(
  doctor: DoctorDocument,
  appointmentId: string,
  attendance: AttendanceInput
): Promise<PublicAppointment> {
  await expireStaleAppointments();
  const appointment = await findOperatorAppointment(doctor, appointmentId);

  if (appointment.status === "pending") {
    throw new AppError(
      409,
      "Attendance can only be marked after the appointment is confirmed and paid.",
      "APPOINTMENT_NOT_STARTABLE"
    );
  }
  if (appointment.status !== "confirmed" && appointment.status !== "in-progress") {
    throw new AppError(
      409,
      "Attendance cannot be changed for a completed or cancelled appointment.",
      "APPOINTMENT_NOT_EDITABLE"
    );
  }

  const updated = await Appointment.findOneAndUpdate(
    {
      _id: appointment._id,
      doctor: doctor._id,
      status: { $in: ["confirmed", "in-progress"] },
    },
    {
      $set: {
        attendance,
        attendedAt: attendance === "present" ? new Date() : null,
      },
    },
    { returnDocument: "after" }
  );
  if (!updated) {
    throw new AppError(
      409,
      "This appointment was just updated. Please refresh and try again.",
      "APPOINTMENT_NOT_EDITABLE"
    );
  }

  return loadOperatorAppointment(appointmentId);
}

/**
 * Starts a confirmed consultation (confirmed -> in-progress) and records the
 * patient as present. Starting is only allowed once.
 */
export async function startConsultation(
  doctor: DoctorDocument,
  appointmentId: string
): Promise<PublicAppointment> {
  await expireStaleAppointments();
  const appointment = await findOperatorAppointment(doctor, appointmentId);

  if (appointment.status === "in-progress") {
    throw new AppError(
      409,
      "This consultation has already been started.",
      "APPOINTMENT_ALREADY_IN_PROGRESS"
    );
  }
  if (appointment.status !== "confirmed") {
    throw new AppError(
      409,
      appointment.status === "pending"
        ? "This appointment is still awaiting payment confirmation."
        : "Only confirmed appointments can be started.",
      "APPOINTMENT_NOT_STARTABLE"
    );
  }

  const now = new Date();
  const updated = await Appointment.findOneAndUpdate(
    { _id: appointment._id, doctor: doctor._id, status: "confirmed" },
    {
      $set: {
        status: "in-progress",
        startedAt: now,
        attendance: "present",
        attendedAt: appointment.attendedAt ?? now,
      },
    },
    { returnDocument: "after" }
  );
  if (!updated) {
    throw new AppError(
      409,
      "This appointment can no longer be started. Please refresh and try again.",
      "APPOINTMENT_NOT_STARTABLE"
    );
  }

  return loadOperatorAppointment(appointmentId);
}

/**
 * Completes an in-progress consultation (in-progress -> completed) and saves
 * the doctor's consultation notes. Notes are required.
 */
export async function completeConsultation(
  doctor: DoctorDocument,
  appointmentId: string,
  consultationNotes: string
): Promise<PublicAppointment> {
  const appointment = await findOperatorAppointment(doctor, appointmentId);

  if (appointment.status === "completed") {
    throw new AppError(
      409,
      "This consultation is already completed.",
      "APPOINTMENT_ALREADY_COMPLETED"
    );
  }
  if (appointment.status !== "in-progress") {
    throw new AppError(
      409,
      "Start the consultation before marking it as completed.",
      "APPOINTMENT_NOT_IN_PROGRESS"
    );
  }

  const now = new Date();
  const updated = await Appointment.findOneAndUpdate(
    { _id: appointment._id, doctor: doctor._id, status: "in-progress" },
    {
      $set: {
        status: "completed",
        completedAt: now,
        consultationNotes,
        attendance: "present",
        attendedAt: appointment.attendedAt ?? now,
      },
    },
    { returnDocument: "after" }
  );
  if (!updated) {
    throw new AppError(
      409,
      "This consultation can no longer be completed. Please refresh and try again.",
      "APPOINTMENT_NOT_IN_PROGRESS"
    );
  }

  return loadOperatorAppointment(appointmentId);
}

/**
 * Issues (or revises) the digital prescription for an in-progress or
 * completed consultation. The doctor and appointment come from the session.
 */
export async function issuePrescription(
  doctor: DoctorDocument,
  appointmentId: string,
  input: PrescriptionInput
): Promise<PublicAppointment> {
  const appointment = await findOperatorAppointment(doctor, appointmentId);

  if (appointment.status !== "in-progress" && appointment.status !== "completed") {
    throw new AppError(
      409,
      "Prescriptions can only be issued during or after a consultation.",
      "APPOINTMENT_NOT_IN_CONSULTATION"
    );
  }

  const prescription: IPrescription = {
    medications: input.medications.map((medication) => ({
      name: medication.name,
      dosage: medication.dosage,
      frequency: medication.frequency,
      duration: medication.duration,
      ...(medication.instructions?.trim()
        ? { instructions: medication.instructions.trim() }
        : {}),
    })),
    ...(input.advice?.trim() ? { advice: input.advice.trim() } : {}),
    issuedAt: new Date(),
  };

  const updated = await Appointment.findOneAndUpdate(
    {
      _id: appointment._id,
      doctor: doctor._id,
      status: { $in: ["in-progress", "completed"] },
    },
    { $set: { prescription } },
    { returnDocument: "after" }
  );
  if (!updated) {
    throw new AppError(
      409,
      "This appointment changed while saving the prescription. Please refresh and try again.",
      "APPOINTMENT_NOT_IN_CONSULTATION"
    );
  }

  return loadOperatorAppointment(appointmentId);
}
