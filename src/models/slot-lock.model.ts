import mongoose, { Schema, type HydratedDocument, type Model, type Types } from "mongoose";

/**
 * Short-lived per-doctor, per-day lock held while a slot is created or edited.
 * It serialises overlapping checks so two concurrent requests cannot both
 * create conflicting slots for the same doctor and date.
 */
export interface ISlotLock {
  doctor: Types.ObjectId;
  date: string;
  token: string;
  expiresAt: Date;
  createdAt: Date;
}

export type SlotLockDocument = HydratedDocument<ISlotLock>;

const slotLockSchema = new Schema<ISlotLock>(
  {
    doctor: { type: Schema.Types.ObjectId, ref: "Doctor", required: true },
    date: { type: String, required: true },
    token: { type: String, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

slotLockSchema.index({ doctor: 1, date: 1 }, { unique: true });
// MongoDB removes locks whose holder crashed and never released them.
slotLockSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const SlotLock: Model<ISlotLock> =
  (mongoose.models.SlotLock as Model<ISlotLock> | undefined) ??
  mongoose.model<ISlotLock>("SlotLock", slotLockSchema);
