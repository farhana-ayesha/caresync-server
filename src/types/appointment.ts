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

export interface PublicAppointment {
  id: string;
  slotId: string;
  date: string;
  startTime: string;
  endTime: string;
  mode: SlotMode;
  fee: number;
  symptoms: string;
  status: "pending" | "confirmed" | "in-progress" | "completed" | "cancelled";
  paymentStatus: "unpaid" | "paid";
  cancellationReason:
    | "user_cancelled"
    | "payment_failed"
    | "payment_cancelled"
    | "hold_expired"
    | null;
  holdExpiresAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
  doctor: PublicAppointmentDoctor;
  patient?: PublicAppointmentPatient;
}
