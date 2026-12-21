import mongoose, { type Types } from "mongoose";
import type { PublicPayment } from "../types/payment.js";

interface PopulatedUserRef {
  _id: Types.ObjectId;
  name?: string;
  email?: string;
  slug?: string;
  profileImage?: string | null;
}

interface PaymentDoctorRef {
  _id: Types.ObjectId;
  doctorName?: string;
  specialization?: string;
  clinicName?: string;
  clinicAddress?: string;
  city?: string;
  area?: string | null;
  licenseNumber?: string;
  user?: PopulatedUserRef | Types.ObjectId | null;
  department?: PopulatedUserRef | Types.ObjectId | null;
}

interface PaymentAppointmentRef {
  _id: Types.ObjectId;
  date: string;
  startTime: string;
  endTime: string;
  mode: "in-person" | "online";
  fee: number;
  status: "pending" | "confirmed" | "in-progress" | "completed" | "cancelled";
  doctor?: PaymentDoctorRef | Types.ObjectId | null;
}

interface PaymentLike {
  _id: Types.ObjectId;
  tranId: string;
  amount: number;
  currency: "BDT";
  provider: "sslcommerz";
  status: "pending" | "paid" | "failed" | "cancelled";
  receiptNumber?: string | null;
  paymentMethod?: string | null;
  gatewayStatus?: string | null;
  bankTranId?: string | null;
  valId?: string | null;
  failureReason?: string | null;
  validatedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
  patient?: PopulatedUserRef | Types.ObjectId | null;
  appointment?: PaymentAppointmentRef | Types.ObjectId | null;
}

/**
 * Populate paths for a payment. Only non-clinical fields are selected:
 * appointment symptoms, notes and prescriptions are never loaded here.
 */
export const PAYMENT_POPULATE = [
  {
    path: "appointment",
    select: "date startTime endTime mode fee status doctor",
    populate: {
      path: "doctor",
      select:
        "doctorName specialization clinicName clinicAddress city area licenseNumber user department",
      populate: [
        { path: "user", select: "name profileImage" },
        { path: "department", select: "name slug" },
      ],
    },
  },
  { path: "patient", select: "name email" },
];

/**
 * True for a document/object that was replaced by `.populate()`, false for a
 * raw ObjectId reference or null. Lets the API shape helpers accept both
 * populated and unpopulated documents without unsafe casts.
 */
function isPopulated<T extends object>(
  value: T | Types.ObjectId | null | undefined
): value is T {
  return (
    typeof value === "object" &&
    value !== null &&
    !(value instanceof mongoose.Types.ObjectId)
  );
}

/**
 * Converts a payment document (with `appointment` populated) into the safe
 * API shape. The patient summary is only added when explicitly requested,
 * i.e. for admin oversight views.
 */
export function toPublicPayment(
  payment: PaymentLike,
  options: { includePatient?: boolean } = {}
): PublicPayment {
  const appointment = isPopulated(payment.appointment)
    ? payment.appointment
    : null;
  const doctor =
    appointment && isPopulated(appointment.doctor)
      ? appointment.doctor
      : null;
  const doctorUser = doctor && isPopulated(doctor.user) ? doctor.user : null;
  const department =
    doctor && isPopulated(doctor.department) ? doctor.department : null;

  const base: PublicPayment = {
    id: payment._id.toString(),
    tranId: payment.tranId,
    amount: payment.amount,
    currency: payment.currency,
    provider: payment.provider,
    status: payment.status,
    receiptNumber: payment.receiptNumber ?? null,
    paymentMethod: payment.paymentMethod ?? null,
    gatewayStatus: payment.gatewayStatus ?? null,
    bankTranId: payment.bankTranId ?? null,
    valId: payment.valId ?? null,
    failureReason: payment.failureReason ?? null,
    paidAt: payment.validatedAt?.toISOString() ?? null,
    createdAt: payment.createdAt.toISOString(),
    updatedAt: payment.updatedAt.toISOString(),
    appointment: {
      id: appointment?._id.toString() ?? "",
      date: appointment?.date ?? "",
      startTime: appointment?.startTime ?? "",
      endTime: appointment?.endTime ?? "",
      mode: appointment?.mode ?? "in-person",
      fee: appointment?.fee ?? payment.amount,
      status: appointment?.status ?? "pending",
      doctor: {
        id: doctor?._id.toString() ?? "",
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
    },
  };

  if (options.includePatient && isPopulated(payment.patient)) {
    const patient = payment.patient;
    base.patient = {
      id: patient._id.toString(),
      name: patient.name ?? "",
      email: patient.email ?? "",
    };
  }

  return base;
}
