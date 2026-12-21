import mongoose, { Schema, type HydratedDocument, type Model, type Types } from "mongoose";
import { SLOT_MODES, type SlotMode } from "./slot.model.js";

export const APPOINTMENT_STATUSES = [
  "pending",
  "confirmed",
  "in-progress",
  "completed",
  "cancelled",
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

export const CANCELLATION_REASONS = [
  "user_cancelled",
  "payment_failed",
  "payment_cancelled",
  "hold_expired",
] as const;
export type CancellationReason = (typeof CANCELLATION_REASONS)[number];

export const PAYMENT_STATUSES = ["unpaid", "paid"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export interface IAppointment {
  patient: Types.ObjectId;
  doctor: Types.ObjectId;
  slot: Types.ObjectId;
  /** Copy of the slot details at booking time, so history never changes. */
  date: string;
  startTime: string;
  endTime: string;
  mode: SlotMode;
  fee: number;
  symptoms: string;
  status: AppointmentStatus;
  paymentStatus: PaymentStatus;
  cancellationReason?: CancellationReason | null;
  cancelledAt?: Date | null;
  /** Deadline for paying a pending appointment before the hold is released. */
  holdExpiresAt?: Date | null;
  /** Token of the slot hold created by this booking, used when releasing it. */
  slotLockToken?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type AppointmentDocument = HydratedDocument<IAppointment>;

const appointmentSchema = new Schema<IAppointment>(
  {
    patient: { type: Schema.Types.ObjectId, ref: "User", required: true },
    doctor: { type: Schema.Types.ObjectId, ref: "Doctor", required: true },
    slot: { type: Schema.Types.ObjectId, ref: "Slot", required: true },
    date: { type: String, required: true },
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
    mode: { type: String, enum: SLOT_MODES, required: true },
    fee: { type: Number, required: true, min: 0, max: 1_000_000 },
    symptoms: { type: String, required: true, trim: true, maxlength: 1000 },
    status: {
      type: String,
      enum: APPOINTMENT_STATUSES,
      default: "pending",
      required: true,
    },
    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: "unpaid",
      required: true,
    },
    cancellationReason: {
      type: String,
      enum: CANCELLATION_REASONS,
      default: null,
    },
    cancelledAt: { type: Date, default: null },
    holdExpiresAt: { type: Date, default: null },
    slotLockToken: { type: String, default: null },
  },
  { timestamps: true }
);

// Database-level guarantee: a slot can only have one live appointment.
// Cancelled appointments are excluded so the slot can be booked again.
appointmentSchema.index(
  { slot: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ["pending", "confirmed", "in-progress", "completed"] },
    },
  }
);
// Used for patient appointment lists and overlap checks.
appointmentSchema.index({ patient: 1, date: -1, startTime: -1 });
appointmentSchema.index({ doctor: 1, date: 1, startTime: 1 });
// Used by the background job that expires unpaid holds.
appointmentSchema.index({ status: 1, holdExpiresAt: 1 });

export const Appointment: Model<IAppointment> =
  (mongoose.models.Appointment as Model<IAppointment> | undefined) ??
  mongoose.model<IAppointment>("Appointment", appointmentSchema);
