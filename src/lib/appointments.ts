import type { Types } from "mongoose";
import type { SlotDocument } from "../models/slot.model.js";
import type {
  OperatorSlot,
  PublicAppointment,
  PublicSlot,
} from "../types/appointment.js";

interface PopulatedRef {
  _id: Types.ObjectId;
  name?: string;
  email?: string;
  phone?: string | null;
  profileImage?: string | null;
  slug?: string;
}

interface AppointmentLike {
  _id: Types.ObjectId;
  patient?: PopulatedRef | Types.ObjectId | null;
  doctor?: {
    _id: Types.ObjectId;
    doctorName?: string;
    specialization?: string;
    clinicName?: string;
    clinicAddress?: string;
    city?: string;
    area?: string | null;
    licenseNumber?: string;
    user?: PopulatedRef | Types.ObjectId | null;
    department?: PopulatedRef | Types.ObjectId | null;
  } | null;
  slot: Types.ObjectId;
  date: string;
  startTime: string;
  endTime: string;
  mode: "in-person" | "online";
  fee: number;
  symptoms: string;
  status: "pending" | "confirmed" | "in-progress" | "completed" | "cancelled";
  paymentStatus: "unpaid" | "paid";
  cancellationReason?:
    | "user_cancelled"
    | "payment_failed"
    | "payment_cancelled"
    | "hold_expired"
    | null;
  holdExpiresAt?: Date | null;
  cancelledAt?: Date | null;
  attendance?: "awaiting" | "present" | "no-show";
  attendedAt?: Date | null;
  startedAt?: Date | null;
  completedAt?: Date | null;
  consultationNotes?: string | null;
  prescription?: {
    medications: Array<{
      name: string;
      dosage: string;
      frequency: string;
      duration: string;
      instructions?: string | null;
    }>;
    advice?: string | null;
    issuedAt: Date;
  } | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Populate paths needed to present an appointment safely on the client. */
export const APPOINTMENT_POPULATE = [
  {
    path: "doctor",
    select:
      "doctorName specialization clinicName clinicAddress city area licenseNumber user department",
    populate: [
      { path: "user", select: "name profileImage" },
      { path: "department", select: "name slug" },
    ],
  },
  { path: "patient", select: "name email phone profileImage" },
];

/** Public shape of an available slot shown on the doctor profile page. */
export function toPublicSlot(slot: SlotDocument): PublicSlot {
  return {
    id: slot._id.toString(),
    date: slot.date,
    startTime: slot.startTime,
    endTime: slot.endTime,
    consultationFee: slot.consultationFee,
    mode: slot.mode,
  };
}

/** Slot shape shown to the operator who owns it, including its live status. */
export function toOperatorSlot(slot: SlotDocument): OperatorSlot {
  const holdActive =
    slot.status === "held" &&
    slot.lockExpiresAt instanceof Date &&
    slot.lockExpiresAt.getTime() > Date.now();

  return {
    ...toPublicSlot(slot),
    status: slot.status,
    lockExpiresAt: holdActive ? slot.lockExpiresAt!.toISOString() : null,
    createdAt: slot.createdAt.toISOString(),
  };
}

/**
 * Converts an appointment document (with `doctor` and optionally `patient`
 * populated) into the safe API shape. The patient object is only included
 * when explicitly requested (i.e. for the treating doctor).
 */
export function toPublicAppointment(
  appointment: AppointmentLike,
  options: { includePatient?: boolean } = {}
): PublicAppointment {
  const doctor = appointment.doctor;
  const doctorUser = doctor?.user as PopulatedRef | null | undefined;
  const department = doctor?.department as PopulatedRef | null | undefined;

  const base: PublicAppointment = {
    id: appointment._id.toString(),
    slotId: appointment.slot.toString(),
    date: appointment.date,
    startTime: appointment.startTime,
    endTime: appointment.endTime,
    mode: appointment.mode,
    fee: appointment.fee,
    symptoms: appointment.symptoms,
    status: appointment.status,
    paymentStatus: appointment.paymentStatus,
    cancellationReason: appointment.cancellationReason ?? null,
    holdExpiresAt: appointment.holdExpiresAt?.toISOString() ?? null,
    cancelledAt: appointment.cancelledAt?.toISOString() ?? null,
    createdAt: appointment.createdAt.toISOString(),
    updatedAt: appointment.updatedAt.toISOString(),
    attendance: appointment.attendance ?? "awaiting",
    attendedAt: appointment.attendedAt?.toISOString() ?? null,
    startedAt: appointment.startedAt?.toISOString() ?? null,
    completedAt: appointment.completedAt?.toISOString() ?? null,
    consultationNotes: appointment.consultationNotes ?? null,
    prescription: appointment.prescription
      ? {
          medications: appointment.prescription.medications.map((medication) => ({
            name: medication.name,
            dosage: medication.dosage,
            frequency: medication.frequency,
            duration: medication.duration,
            instructions: medication.instructions ?? null,
          })),
          advice: appointment.prescription.advice ?? null,
          issuedAt: appointment.prescription.issuedAt.toISOString(),
        }
      : null,
    doctor: {
      id: doctor?._id?.toString() ?? "",
      name: doctor?.doctorName ?? "",
      profileImage: doctorUser?.profileImage ?? null,
      specialization: doctor?.specialization ?? "",
      department: {
        name: department?.name ?? "",
        slug: department?.slug ?? "",
      },
      clinicName: doctor?.clinicName ?? "",
      clinicAddress: doctor?.clinicAddress ?? "",
      city: doctor?.city ?? "",
      area: doctor?.area ?? null,
      licenseNumber: doctor?.licenseNumber ?? "",
    },
  };

  if (options.includePatient && appointment.patient) {
    const patient = appointment.patient as PopulatedRef;
    base.patient = {
      id: patient._id.toString(),
      name: patient.name ?? "",
      email: patient.email ?? "",
      phone: patient.phone ?? null,
      profileImage: patient.profileImage ?? null,
    };
  }

  return base;
}
