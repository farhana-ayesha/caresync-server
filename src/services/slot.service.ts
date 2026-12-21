import { AppError } from "../lib/api-response.js";
import { isEndAfterStart } from "../lib/slot-time.js";
import { isPastSlot } from "../lib/time.js";
import { Slot, type SlotDocument, type SlotMode } from "../models/slot.model.js";
import { Doctor, type DoctorDocument } from "../models/doctor.model.js";
import { withSlotLock } from "./slot-lock.service.js";
import { expireStaleAppointments } from "./appointment.service.js";

export interface SlotInput {
  date: string;
  startTime: string;
  endTime: string;
  consultationFee: number;
  mode: SlotMode;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function assertSlotIsSchedulable(input: SlotInput): void {
  if (!isEndAfterStart(input.startTime, input.endTime)) {
    throw new AppError(
      400,
      "Validation failed",
      "VALIDATION_ERROR",
      [{ field: "endTime", message: "End time must be after start time" }]
    );
  }
  if (isPastSlot(input.date, input.startTime)) {
    throw new AppError(
      400,
      "Slots must be scheduled in the future (Bangladesh time).",
      "SLOT_IN_PAST"
    );
  }
}

async function findOverlappingSlot(
  doctorId: string,
  input: SlotInput,
  excludeSlotId?: string
) {
  const filter: Record<string, unknown> = {
    doctor: doctorId,
    date: input.date,
    startTime: { $lt: input.endTime },
    endTime: { $gt: input.startTime },
  };
  if (excludeSlotId) filter._id = { $ne: excludeSlotId };
  return Slot.findOne(filter);
}

/** Creates an available slot for the doctor, rejecting overlapping times. */
export async function createSlot(
  doctor: DoctorDocument,
  input: SlotInput
): Promise<SlotDocument> {
  assertSlotIsSchedulable(input);
  const doctorId = doctor._id.toString();

  return withSlotLock(doctorId, input.date, async () => {
    const overlapping = await findOverlappingSlot(doctorId, input);
    if (overlapping) {
      throw new AppError(
        409,
        `This time overlaps with your existing slot (${overlapping.startTime}–${overlapping.endTime}).`,
        "SLOT_OVERLAP"
      );
    }

    try {
      return await Slot.create({
        doctor: doctor._id,
        ...input,
        status: "available",
        heldBy: null,
        lockToken: null,
        lockExpiresAt: null,
      });
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppError(
          409,
          "A slot with this start time already exists for this date.",
          "SLOT_OVERLAP"
        );
      }
      throw error;
    }
  });
}

/** Loads one of the doctor's own slots or throws 404. */
export async function findOwnedSlot(
  doctor: DoctorDocument,
  slotId: string
): Promise<SlotDocument> {
  const slot = await Slot.findOne({ _id: slotId, doctor: doctor._id });
  if (!slot) {
    throw new AppError(404, "Slot not found", "SLOT_NOT_FOUND");
  }
  return slot;
}

function assertSlotIsFree(slot: SlotDocument, action: "edit" | "delete"): void {
  if (slot.status === "booked") {
    throw new AppError(
      409,
      action === "edit"
        ? "Booked slots cannot be edited."
        : "Booked slots cannot be deleted.",
      action === "edit" ? "SLOT_NOT_EDITABLE" : "SLOT_NOT_DELETABLE"
    );
  }
  if (
    slot.status === "held" &&
    slot.lockExpiresAt instanceof Date &&
    slot.lockExpiresAt.getTime() > Date.now()
  ) {
    throw new AppError(
      409,
      action === "edit"
        ? "This slot is temporarily held by a patient and cannot be edited until the hold expires."
        : "This slot is temporarily held by a patient and cannot be deleted until the hold expires.",
      action === "edit" ? "SLOT_NOT_EDITABLE" : "SLOT_NOT_DELETABLE"
    );
  }
}

/** Edits an available slot after re-checking the schedule for overlaps. */
export async function updateSlot(
  doctor: DoctorDocument,
  slotId: string,
  patch: Partial<SlotInput>
): Promise<SlotDocument> {
  const existing = await findOwnedSlot(doctor, slotId);
  assertSlotIsFree(existing, "edit");

  const next: SlotInput = {
    date: patch.date ?? existing.date,
    startTime: patch.startTime ?? existing.startTime,
    endTime: patch.endTime ?? existing.endTime,
    consultationFee: patch.consultationFee ?? existing.consultationFee,
    mode: patch.mode ?? existing.mode,
  };
  assertSlotIsSchedulable(next);

  const doctorId = doctor._id.toString();

  return withSlotLock(doctorId, next.date, async () => {
    // Re-read inside the lock: a patient may have booked it a moment ago.
    const current = await Slot.findOne({ _id: slotId, doctor: doctor._id });
    if (!current) {
      throw new AppError(404, "Slot not found", "SLOT_NOT_FOUND");
    }
    assertSlotIsFree(current, "edit");

    const overlapping = await findOverlappingSlot(
      doctorId,
      next,
      current._id.toString()
    );
    if (overlapping) {
      throw new AppError(
        409,
        `This time overlaps with your existing slot (${overlapping.startTime}–${overlapping.endTime}).`,
        "SLOT_OVERLAP"
      );
    }

    try {
      const updated = await Slot.findOneAndUpdate(
        {
          _id: current._id,
          doctor: doctor._id,
          $or: [
            { status: "available" },
            { status: "held", lockExpiresAt: { $lte: new Date() } },
          ],
        },
        {
          $set: {
            ...next,
            status: "available",
            heldBy: null,
            lockToken: null,
            lockExpiresAt: null,
          },
        },
        { returnDocument: "after" }
      );
      if (!updated) {
        throw new AppError(
          409,
          "This slot was just booked or held by a patient and can no longer be edited.",
          "SLOT_NOT_EDITABLE"
        );
      }
      return updated;
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppError(
          409,
          "A slot with this start time already exists for this date.",
          "SLOT_OVERLAP"
        );
      }
      throw error;
    }
  });
}

/** Deletes one of the doctor's slots when nobody is holding or booked on it. */
export async function deleteSlot(
  doctor: DoctorDocument,
  slotId: string
): Promise<void> {
  await expireStaleAppointments();

  const existing = await findOwnedSlot(doctor, slotId);
  assertSlotIsFree(existing, "delete");

  const result = await Slot.deleteOne({
    _id: existing._id,
    doctor: doctor._id,
    $or: [
      { status: "available" },
      { status: "held", lockExpiresAt: { $lte: new Date() } },
    ],
  });

  if (result.deletedCount === 0) {
    throw new AppError(
      409,
      "This slot was just booked or held by a patient and can no longer be deleted.",
      "SLOT_NOT_DELETABLE"
    );
  }
}
