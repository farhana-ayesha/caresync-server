import crypto from "node:crypto";
import mongoose from "mongoose";
import { env } from "../config/env.js";
import { AppError } from "../lib/api-response.js";
import { Appointment } from "../models/appointment.model.js";
import { Doctor } from "../models/doctor.model.js";
import { Payment, type PaymentDocument } from "../models/payment.model.js";
import { Slot } from "../models/slot.model.js";
import { User } from "../models/user.model.js";
import type { PaymentInitResult } from "../types/payment.js";
import { expireStaleAppointments } from "./appointment.service.js";
import {
  sslcommerzGateway,
  type ValidatedGatewayPayment,
} from "./sslcommerz.service.js";

const MAX_FAILURE_REASON_LENGTH = 160;

export type PaymentCallbackOutcome = "paid" | "pending" | "failed" | "cancelled";

export interface PaymentCallbackResult {
  paymentId: string;
  outcome: PaymentCallbackOutcome;
}

/** Keeps user-facing failure text short and free of control characters. */
export function sanitizeFailureReason(
  value: unknown,
  fallback = "The payment could not be completed."
): string {
  const text = typeof value === "string" ? value : "";
  const cleaned = text
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return fallback;
  if (cleaned.length <= MAX_FAILURE_REASON_LENGTH) return cleaned;
  return `${cleaned.slice(0, MAX_FAILURE_REASON_LENGTH - 3)}...`;
}

/**
 * SSLCommerz requires a unique tran_id of at most 30 characters.
 * Example: CS-M8X1K2AB-9F3A1C4B7D2E6A80
 */
function generateTranId(): string {
  const stamp = Date.now().toString(36).toUpperCase();
  const random = crypto.randomBytes(8).toString("hex").toUpperCase();
  return `CS-${stamp}-${random}`;
}

/** Receipt numbers are derived from the payment id so they are stable and unique. */
function buildReceiptNumber(paymentId: string): string {
  return `CSR-${paymentId.slice(-10).toUpperCase()}`;
}

/**
 * Starts (or reuses) an SSLCommerz hosted checkout session for one of the
 * patient's pending, unpaid appointments.
 *
 * The slot stays held while the patient is on the gateway page. The payment is
 * only marked paid after the gateway callback is verified with SSLCommerz's
 * validation API (see `processSuccessCallback`).
 */
export async function initiatePayment(
  patientId: string,
  appointmentId: string
): Promise<PaymentInitResult> {
  if (!sslcommerzGateway.isConfigured()) {
    throw new AppError(
      503,
      "Online payment is not available right now. Please try again later or contact support.",
      "PAYMENT_GATEWAY_NOT_CONFIGURED"
    );
  }

  // Release any expired holds first so an expired booking is reported clearly.
  await expireStaleAppointments();

  const appointment = await Appointment.findOne({
    _id: appointmentId,
    patient: patientId,
  });
  if (!appointment) {
    throw new AppError(404, "Appointment not found", "APPOINTMENT_NOT_FOUND");
  }

  if (appointment.status === "cancelled") {
    const message =
      appointment.cancellationReason === "hold_expired"
        ? "The payment hold for this appointment has expired. Please book a new appointment."
        : "This appointment was cancelled and can no longer be paid.";
    throw new AppError(409, message, "APPOINTMENT_NOT_PAYABLE");
  }
  if (appointment.paymentStatus === "paid") {
    throw new AppError(
      409,
      "This appointment has already been paid.",
      "APPOINTMENT_ALREADY_PAID"
    );
  }
  if (appointment.status !== "pending") {
    throw new AppError(
      409,
      "This appointment can no longer be paid online.",
      "APPOINTMENT_NOT_PAYABLE"
    );
  }

  const slot = await Slot.findById(appointment.slot);
  const slotStillHeld =
    slot !== null &&
    slot.status === "held" &&
    slot.heldBy?.toString() === patientId &&
    Boolean(appointment.slotLockToken) &&
    slot.lockToken === appointment.slotLockToken;
  if (!slotStillHeld) {
    throw new AppError(
      409,
      "The slot reservation for this appointment is no longer active. Please book a new appointment.",
      "APPOINTMENT_NOT_PAYABLE"
    );
  }

  // Reuse an open payment session so refreshing or retrying does not create
  // duplicate pending payments for the same appointment.
  const pendingPayments = await Payment.find({
    appointment: appointment._id,
    patient: patientId,
    status: "pending",
  }).sort({ createdAt: -1 });

  for (const existing of pendingPayments) {
    if (existing.gatewayPageUrl && existing.amount === appointment.fee) {
      return {
        paymentId: existing._id.toString(),
        tranId: existing.tranId,
        amount: existing.amount,
        currency: "BDT",
        gatewayUrl: existing.gatewayPageUrl,
      };
    }
  }
  if (pendingPayments.length > 0) {
    await Payment.updateMany(
      { _id: { $in: pendingPayments.map((item) => item._id) }, status: "pending" },
      {
        $set: {
          status: "failed",
          failureReason: "Replaced by a new payment attempt.",
        },
      }
    );
  }

  const patient = await User.findById(patientId).select("name email phone");
  if (!patient) {
    throw new AppError(
      401,
      "Your session is invalid or has expired. Please log in again.",
      "UNAUTHORIZED"
    );
  }
  const doctor = await Doctor.findById(appointment.doctor).select(
    "doctorName specialization"
  );

  const tranId = generateTranId();
  const payment = await Payment.create({
    appointment: appointment._id,
    patient: patient._id,
    doctor: appointment.doctor,
    amount: appointment.fee,
    currency: "BDT",
    provider: "sslcommerz",
    tranId,
    status: "pending",
  });

  try {
    const session = await sslcommerzGateway.initiate({
      paymentId: payment._id.toString(),
      tranId,
      amount: appointment.fee,
      customer: {
        name: patient.name,
        email: patient.email,
        phone: patient.phone ?? null,
      },
      productName: `Consultation with ${doctor?.doctorName ?? "a CareSync specialist"}`,
      productCategory: "Healthcare",
      callbackBaseUrl: env.SERVER_URL || env.CLIENT_URL,
    });

    await Payment.updateOne(
      { _id: payment._id, status: "pending" },
      {
        $set: {
          gatewaySessionId: session.sessionId,
          gatewayPageUrl: session.gatewayPageUrl,
        },
      }
    );

    return {
      paymentId: payment._id.toString(),
      tranId,
      amount: appointment.fee,
      currency: "BDT",
      gatewayUrl: session.gatewayPageUrl,
    };
  } catch (error) {
    const reason =
      error instanceof AppError ? error.message : "Could not start the payment session.";
    await Payment.updateOne(
      { _id: payment._id, status: "pending" },
      { $set: { status: "failed", failureReason: sanitizeFailureReason(reason) } }
    );
    if (error instanceof AppError) throw error;
    throw new AppError(
      502,
      "Could not start the payment session. Please try again shortly.",
      "PAYMENT_GATEWAY_ERROR"
    );
  }
}

/** Returns why a validated gateway payment does not match our payment record, or null when it matches. */
function getValidationMismatch(
  payment: PaymentDocument,
  validation: ValidatedGatewayPayment
): string | null {
  if (validation.tranId !== payment.tranId) {
    return "The validated transaction did not match this payment.";
  }
  if (validation.currency !== "BDT") {
    return "The validated currency did not match the expected currency.";
  }
  if (
    !Number.isFinite(validation.amount) ||
    Math.abs(validation.amount - payment.amount) > 0.01
  ) {
    return "The validated amount did not match the consultation fee.";
  }
  if (validation.valueA && validation.valueA !== payment._id.toString()) {
    return "The validated payment reference did not match this order.";
  }
  return null;
}

/**
 * Handles a "success" signal from SSLCommerz (browser redirect or IPN).
 *
 * The callback parameters are never trusted directly: the payment is only
 * confirmed after the validation API confirms it is VALID/VALIDATED and the
 * transaction id, amount, currency and reference match our record.
 *
 * Returns null when the tran_id is unknown to us. When the validation API is
 * temporarily unreachable the payment stays pending so the callback/IPN can be
 * retried.
 */
export async function processSuccessCallback(
  tranId: string,
  valId: string
): Promise<PaymentCallbackResult | null> {
  const payment = await Payment.findOne({ tranId });
  if (!payment) return null;
  const paymentId = payment._id.toString();

  if (payment.status === "paid") return { paymentId, outcome: "paid" };
  if (payment.status === "failed" || payment.status === "cancelled") {
    return { paymentId, outcome: payment.status };
  }

  if (!valId) {
    await settleFailedPayment(
      tranId,
      "failed",
      "The gateway did not return a validation id."
    );
    return { paymentId, outcome: "failed" };
  }

  let validation: ValidatedGatewayPayment;
  try {
    validation = await sslcommerzGateway.validate(valId);
  } catch (error) {
    if (
      error instanceof AppError &&
      (error.code === "PAYMENT_VALIDATION_UNAVAILABLE" ||
        error.code === "PAYMENT_GATEWAY_NOT_CONFIGURED")
    ) {
      return { paymentId, outcome: "pending" };
    }
    throw error;
  }

  const gatewayStatus = validation.status.toUpperCase();
  if (gatewayStatus === "CANCELLED" || gatewayStatus === "CANCELED") {
    await settleFailedPayment(
      tranId,
      "cancelled",
      "The payment was cancelled at the gateway."
    );
    return { paymentId, outcome: "cancelled" };
  }
  if (gatewayStatus !== "VALID" && gatewayStatus !== "VALIDATED") {
    await settleFailedPayment(
      tranId,
      "failed",
      `The gateway reported the payment as ${gatewayStatus || "invalid"}.`
    );
    return { paymentId, outcome: "failed" };
  }

  const mismatch = getValidationMismatch(payment, validation);
  if (mismatch) {
    await settleFailedPayment(tranId, "failed", mismatch);
    return { paymentId, outcome: "failed" };
  }

  const outcome = await confirmPayment(paymentId, validation);
  return { paymentId, outcome };
}

/**
 * Atomically confirms a validated payment inside one MongoDB transaction:
 *  - payment: pending -> paid (+ receipt number and gateway references)
 *  - appointment: pending/unpaid -> confirmed/paid
 *  - slot: held (matching hold token) -> booked
 *  - any other pending payments for the same appointment are superseded
 *
 * Safe to call repeatedly: an already-paid payment is returned unchanged.
 */
async function confirmPayment(
  paymentId: string,
  validation: ValidatedGatewayPayment
): Promise<PaymentCallbackOutcome> {
  const session = await mongoose.startSession();
  let outcome: PaymentCallbackOutcome = "failed";

  try {
    await session.withTransaction(async () => {
      const now = new Date();
      const payment = await Payment.findById(paymentId).session(session);
      if (!payment) {
        outcome = "failed";
        return;
      }
      if (payment.status === "paid") {
        outcome = "paid";
        return;
      }
      if (payment.status === "failed" || payment.status === "cancelled") {
        outcome = payment.status;
        return;
      }

      const appointment = await Appointment.findById(payment.appointment).session(
        session
      );
      if (!appointment) {
        await Payment.updateOne(
          { _id: payment._id, status: "pending" },
          {
            $set: {
              status: "failed",
              failureReason: "The appointment for this payment no longer exists.",
            },
          }
        ).session(session);
        outcome = "failed";
        return;
      }

      const slotStillHeld = await Slot.exists({
        _id: appointment.slot,
        status: "held",
        lockToken: appointment.slotLockToken,
        heldBy: appointment.patient,
      }).session(session);
      const payable =
        appointment.status === "pending" &&
        appointment.paymentStatus === "unpaid" &&
        Boolean(appointment.slotLockToken) &&
        Boolean(slotStillHeld);

      if (!payable) {
        let reason: string;
        if (appointment.status === "cancelled") {
          reason =
            appointment.cancellationReason === "hold_expired"
              ? "The payment hold for this appointment expired before the payment was confirmed."
              : "The appointment was cancelled before the payment was confirmed.";
        } else if (
          appointment.paymentStatus === "paid" ||
          appointment.status !== "pending"
        ) {
          reason =
            "This appointment has already been paid or confirmed with another payment.";
        } else {
          reason = "The slot reservation for this appointment is no longer active.";
        }

        await Payment.updateOne(
          { _id: payment._id, status: "pending" },
          { $set: { status: "failed", failureReason: reason } }
        ).session(session);

        // If the appointment is still an unpaid pending booking whose slot was
        // lost, close it so it does not linger in the patient's upcoming list.
        if (
          appointment.status === "pending" &&
          appointment.paymentStatus === "unpaid"
        ) {
          await Appointment.updateOne(
            { _id: appointment._id, status: "pending", paymentStatus: "unpaid" },
            {
              $set: {
                status: "cancelled",
                cancellationReason: "payment_failed",
                cancelledAt: now,
                holdExpiresAt: null,
              },
            }
          ).session(session);
          await Slot.updateOne(
            {
              _id: appointment.slot,
              status: "held",
              lockToken: appointment.slotLockToken,
            },
            {
              $set: {
                status: "available",
                heldBy: null,
                lockToken: null,
                lockExpiresAt: null,
              },
            }
          ).session(session);
        }

        outcome = "failed";
        return;
      }

      const updatedAppointment = await Appointment.findOneAndUpdate(
        { _id: appointment._id, status: "pending", paymentStatus: "unpaid" },
        {
          $set: {
            status: "confirmed",
            paymentStatus: "paid",
            holdExpiresAt: null,
            cancellationReason: null,
            cancelledAt: null,
          },
        },
        { returnDocument: "after", session }
      );
      if (!updatedAppointment) {
        throw new Error("Could not confirm the appointment for this payment.");
      }

      const updatedSlot = await Slot.findOneAndUpdate(
        {
          _id: appointment.slot,
          status: "held",
          lockToken: appointment.slotLockToken,
        },
        {
          $set: {
            status: "booked",
            heldBy: appointment.patient,
            lockToken: null,
            lockExpiresAt: null,
          },
        },
        { returnDocument: "after", session }
      );
      if (!updatedSlot) {
        // Throwing rolls the whole transaction back so the callback can retry.
        throw new Error("Could not confirm the slot for this payment.");
      }

      await Payment.updateOne(
        { _id: payment._id, status: "pending" },
        {
          $set: {
            status: "paid",
            receiptNumber: buildReceiptNumber(payment._id.toString()),
            valId: validation.valId,
            bankTranId: validation.bankTranId,
            gatewayStatus: validation.status,
            paymentMethod: validation.paymentMethod,
            validatedAt: now,
            failureReason: null,
          },
        }
      ).session(session);

      await Payment.updateMany(
        {
          appointment: payment.appointment,
          _id: { $ne: payment._id },
          status: "pending",
        },
        {
          $set: {
            status: "failed",
            failureReason:
              "Superseded by another completed payment for this appointment.",
          },
        }
      ).session(session);

      outcome = "paid";
    });
  } finally {
    await session.endSession();
  }

  return outcome;
}

/**
 * Marks a pending payment as failed/cancelled and, in the same transaction,
 * cancels the still-pending unpaid appointment (reason payment_failed or
 * payment_cancelled) and releases its held slot so another patient can book.
 *
 * Never downgrades a payment that is already paid, and never cancels a
 * confirmed appointment. Safe to call repeatedly (idempotent).
 */
export async function settleFailedPayment(
  tranId: string,
  outcome: "failed" | "cancelled",
  reason?: string
): Promise<PaymentCallbackResult | null> {
  const existing = await Payment.findOne({ tranId }).select("_id");
  if (!existing) return null;
  const paymentId = existing._id.toString();

  const fallbackReason =
    outcome === "cancelled"
      ? "The payment was cancelled before it was completed."
      : "The payment could not be completed.";
  const failureReason = sanitizeFailureReason(reason, fallbackReason);

  const session = await mongoose.startSession();
  let finalOutcome: PaymentCallbackOutcome = outcome;

  try {
    await session.withTransaction(async () => {
      const now = new Date();
      const payment = await Payment.findById(existing._id).session(session);
      if (!payment) {
        finalOutcome = outcome;
        return;
      }
      if (payment.status === "paid") {
        finalOutcome = "paid";
        return;
      }
      if (payment.status === "failed" || payment.status === "cancelled") {
        finalOutcome = payment.status;
        return;
      }

      await Payment.updateOne(
        { _id: payment._id, status: "pending" },
        { $set: { status: outcome, failureReason } }
      ).session(session);

      const appointment = await Appointment.findById(payment.appointment).session(
        session
      );
      if (
        appointment &&
        appointment.status === "pending" &&
        appointment.paymentStatus === "unpaid"
      ) {
        const updatedAppointment = await Appointment.findOneAndUpdate(
          { _id: appointment._id, status: "pending", paymentStatus: "unpaid" },
          {
            $set: {
              status: "cancelled",
              cancellationReason:
                outcome === "cancelled" ? "payment_cancelled" : "payment_failed",
              cancelledAt: now,
              holdExpiresAt: null,
            },
          },
          { returnDocument: "after", session }
        );
        if (updatedAppointment) {
          await Slot.updateOne(
            {
              _id: appointment.slot,
              status: "held",
              lockToken: appointment.slotLockToken,
            },
            {
              $set: {
                status: "available",
                heldBy: null,
                lockToken: null,
                lockExpiresAt: null,
              },
            }
          ).session(session);
        }
      }

      finalOutcome = outcome;
    });
  } finally {
    await session.endSession();
  }

  return { paymentId, outcome: finalOutcome };
}
