import type { PaymentRecordStatus } from "../models/payment.model.js";
import type { SlotMode } from "../models/slot.model.js";
import type { AppointmentStatus } from "../models/appointment.model.js";

export interface PublicPaymentDoctor {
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

/**
 * Non-clinical appointment info attached to a payment. Symptoms, notes and
 * prescriptions are intentionally never included in payment shapes or receipts.
 */
export interface PublicPaymentAppointment {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  mode: SlotMode;
  fee: number;
  status: AppointmentStatus;
  doctor: PublicPaymentDoctor;
}

export interface PublicPaymentPatient {
  id: string;
  name: string;
  email: string;
}

export interface PublicPayment {
  id: string;
  tranId: string;
  amount: number;
  currency: "BDT";
  provider: "sslcommerz";
  status: PaymentRecordStatus;
  receiptNumber: string | null;
  paymentMethod: string | null;
  gatewayStatus: string | null;
  bankTranId: string | null;
  valId: string | null;
  failureReason: string | null;
  /** When the gateway confirmed the payment; null until paid. */
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
  appointment: PublicPaymentAppointment;
  /** Only included when an admin views a payment for oversight. */
  patient?: PublicPaymentPatient;
}

/** Response body of POST /api/payments/init. */
export interface PaymentInitResult {
  paymentId: string;
  tranId: string;
  amount: number;
  currency: "BDT";
  gatewayUrl: string;
}
