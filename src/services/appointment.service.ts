import crypto from "node:crypto";
import mongoose from "mongoose";
import { env } from "../config/env.js";
import { AppError } from "../lib/api-response.js";
import {
  APPOINTMENT_POPULATE,
  toPublicAppointment,
} from "../lib/appointments.js";
import { isPastSlot } from "../lib/time.js";
import {
  Appointment,
  type AppointmentDocument,
} from "../models/appointment.model.js";
import { Doctor } from "../models/doctor.model.js";
import { Payment } from "../models/payment.model.js";
import { Slot } from "../models/slot.model.js";
import type { PublicAppointment } from "../types/appointment.js";

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

/**
 * Cancels pending appointments whose payment hold has expired and releases
 * their slots. Each appointment is handled in a transaction so the slot is
 * never released without cancelling the appointment (or vice versa).
 */
export async function expireStaleAppointments(
  now: Date = new Date()
): Promise<number> {
  const stale = await Appointment.find({
    status: "pending",
    holdExpiresAt: { $lte: now },
  })
    .select("_id")
    .limit(100)
    .lean();

  let expired = 0;

  for (const item of stale) {
    const session = await mongoose.startSession();
    try {
      const didExpire = await session.withTransaction(async () => {
        const cancelled = await Appointment.findOneAndUpdate(
          {
            _id: item._id,
            status: "pending",
            holdExpiresAt: { $lte: now },
          },
          {
            $set: {
              status: "cancelled",
              cancellationReason: "hold_expired",
              cancelledAt: now,
              holdExpiresAt: null,
            },
          },
          { returnDocument: "after", session }
        );
        if (!cancelled) return false;

        await Slot.updateOne(
          {
            _id: cancelled.slot,
            status: "held",
            lockToken: cancelled.slotLockToken,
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

        // Close any open payment attempts so the history does not show a
        // pending payment for an appointment that can no longer be paid.
        await Payment.updateMany(
          { appointment: cancelled._id, status: "pending" },
          {
            $set: {
              status: "failed",
              failureReason:
                "Payment hold expired before the payment was completed.",
            },
          }
        ).session(session);
        return true;
      });
      if (didExpire) expired += 1;
    } finally {
      await session.endSession();
    }
  }

  return expired;
}

/**
 * Books an available slot for a patient.
 *
 * Runs in a single MongoDB transaction:
 *  1. Atomically moves the slot from available (or expired hold) to held.
 *  2. Checks the doctor is still approved and the slot is in the future.
 *  3. Rejects any overlapping live appointment for the same doctor.
 *  4. Creates a pending appointment whose hold expires after
 *     PAYMENT_HOLD_MINUTES.
 *
 * A unique partial index on Appointment.slot guarantees one live appointment
 * per slot, and the transaction makes concurrent requests for the same slot
 * fail cleanly with 409 instead of double booking.
 */
export async function bookSlot(
  patientId: string,
  slotId: string,
  symptoms: string
): Promise<PublicAppointment> {
  await expireStaleAppointments();

  const session = await mongoose.startSession();
  let appointment: AppointmentDocument | undefined;

  try {
    appointment = await session.withTransaction(async () => {
      const now = new Date();
      const holdExpiresAt = new Date(
        now.getTime() + env.PAYMENT_HOLD_MINUTES * 60 * 1000
      );

      const slot = await Slot.findOneAndUpdate(
        {
          _id: slotId,
          $or: [
            { status: "available" },
            { status: "held", lockExpiresAt: { $lte: now } },
          ],
        },
        {
          $set: {
            status: "held",
            heldBy: patientId,
            lockToken: crypto.randomUUID(),
            lockExpiresAt: holdExpiresAt,
          },
        },
        { returnDocument: "after", session }
      );

      if (!slot) {
        const existing = await Slot.findById(slotId).session(session);
        if (!existing) {
          throw new AppError(
            404,
            "This consultation slot no longer exists. Please pick another slot.",
            "SLOT_NOT_FOUND"
          );
        }
        if (existing.status === "booked") {
          throw new AppError(
            409,
            "This slot has already been booked. Please choose another available slot.",
            "SLOT_ALREADY_BOOKED"
          );
        }
        throw new AppError(
          409,
          "This slot is being booked by another patient right now. Please choose another slot or try again shortly.",
          "SLOT_HELD"
        );
      }

      const doctor = await Doctor.findById(slot.doctor).session(session);
      if (
        !doctor ||
        doctor.verificationStatus !== "approved" ||
        doctor.ownerSuspended
      ) {
        throw new AppError(
          409,
          "This doctor is not currently accepting appointments.",
          "DOCTOR_NOT_AVAILABLE"
        );
      }

      if (isPastSlot(slot.date, slot.startTime, now)) {
        throw new AppError(
          400,
          "This slot is in the past and can no longer be booked.",
          "SLOT_IN_PAST"
        );
      }

      // Defensive check: no other live appointment may overlap this time.
      const overlap = await Appointment.findOne({
        doctor: slot.doctor,
        date: slot.date,
        status: { $ne: "cancelled" },
        startTime: { $lt: slot.endTime },
        endTime: { $gt: slot.startTime },
      }).session(session);

      if (overlap) {
        throw new AppError(
          409,
          "This time is no longer available for this doctor. Please choose another slot.",
          "SLOT_OVERLAP"
        );
      }

      const [created] = await Appointment.create(
        [
          {
            patient: patientId,
            doctor: slot.doctor,
            slot: slot._id,
            date: slot.date,
            startTime: slot.startTime,
            endTime: slot.endTime,
            mode: slot.mode,
            fee: slot.consultationFee,
            symptoms,
            status: "pending",
            paymentStatus: "unpaid",
            holdExpiresAt,
            slotLockToken: slot.lockToken,
          },
        ],
        { session }
      );

      if (!created) {
        throw new AppError(
          500,
          "Could not create the appointment. Please try again.",
          "BOOKING_FAILED"
        );
      }
      return created;
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(
        409,
        "This slot has already been booked. Please choose another available slot.",
        "SLOT_ALREADY_BOOKED"
      );
    }
    throw error;
  } finally {
    await session.endSession();
  }

  const populated = await Appointment.findById(appointment!._id).populate(
    APPOINTMENT_POPULATE
  );
  if (!populated) {
    throw new AppError(404, "Appointment not found", "APPOINTMENT_NOT_FOUND");
  }
  return toPublicAppointment(populated);
}

/**
 * Cancels a patient's own pending appointment and immediately releases the
 * held slot so another patient can book it.
 */
export async function cancelPendingAppointment(
  appointmentId: string,
  patientId: string
): Promise<PublicAppointment> {
  const session = await mongoose.startSession();
  let cancelled: AppointmentDocument | undefined;

  try {
    cancelled = await session.withTransaction(async () => {
      const appointment = await Appointment.findOne({
        _id: appointmentId,
        patient: patientId,
      }).session(session);

      if (!appointment) {
        throw new AppError(404, "Appointment not found", "APPOINTMENT_NOT_FOUND");
      }
      if (appointment.status === "cancelled") {
        throw new AppError(
          409,
          "This appointment has already been cancelled.",
          "APPOINTMENT_ALREADY_CANCELLED"
        );
      }
      if (appointment.status !== "pending") {
        throw new AppError(
          409,
          "Only pending appointments can be cancelled online. Please contact support for paid appointments.",
          "APPOINTMENT_NOT_CANCELLABLE"
        );
      }

      const updated = await Appointment.findOneAndUpdate(
        { _id: appointment._id, status: "pending" },
        {
          $set: {
            status: "cancelled",
            cancellationReason: "user_cancelled",
            cancelledAt: new Date(),
            holdExpiresAt: null,
          },
        },
        { returnDocument: "after", session }
      );

      if (!updated) {
        throw new AppError(
          409,
          "This appointment can no longer be cancelled.",
          "APPOINTMENT_NOT_CANCELLABLE"
        );
      }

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

      return updated;
    });
  } finally {
    await session.endSession();
  }

  const populated = await Appointment.findById(cancelled!._id).populate(
    APPOINTMENT_POPULATE
  );
  if (!populated) {
    throw new AppError(404, "Appointment not found", "APPOINTMENT_NOT_FOUND");
  }
  return toPublicAppointment(populated);
}
