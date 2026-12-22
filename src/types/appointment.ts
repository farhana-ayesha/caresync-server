import type {
  AttendanceStatus,
  AppointmentStatus,
  CancellationReason,
  PaymentStatus,
} from "../models/appointment.model.js";
import type { SlotMode } from "../models/slot.model.js";

export interface PublicSlot {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  consultationFee: number;
  mode: SlotMode;
}

export interface OperatorSlot extends PublicSlot {
  status: "available" | "held" | "booked";
  lockExpiresAt: string | null;
  createdAt: string;
}

export interface PublicAppointmentDoctor {
  id: string;
  name: string;
  profileImage: string | null;
  specialization: string;
  department: {
    name: string;
    slug: string;
  };
  clinicName: string;
  clinicAddress: string;
  city: string;
  area: string | null;
  licenseNumber: string;
}

export interface PublicAppointmentPatient {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  profileImage: string | null;
}

export interface PublicPrescriptionMedication {
  name: string;
  dosage: string;
  frequency: string;
  duration: string;
  instructions: string | null;
}

export interface PublicPrescription {
  medications: PublicPrescriptionMedication[];
  advice: string | null;
  issuedAt: string;
}

export interface PublicAppointment {
  id: string;
  slotId: string;
  date: string;
  startTime: string;
  endTime: string;
  mode: SlotMode;
  fee: number;
  symptoms: string;
  status: AppointmentStatus;
  paymentStatus: PaymentStatus;
  cancellationReason: CancellationReason | null;
  holdExpiresAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Clinical progress fields, shown only to the patient and treating doctor. */
  attendance: AttendanceStatus;
  attendedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  consultationNotes: string | null;
  prescription: PublicPrescription | null;
  doctor: PublicAppointmentDoctor;
  patient?: PublicAppointmentPatient;
}
