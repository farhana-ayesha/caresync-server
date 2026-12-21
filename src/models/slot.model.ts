import mongoose, { Schema, type HydratedDocument, type Model, type Types } from "mongoose";

export const SLOT_MODES = ["in-person", "online"] as const;
export type SlotMode = (typeof SLOT_MODES)[number];

export const SLOT_STATUSES = ["available", "held", "booked"] as const;
export type SlotStatus = (typeof SLOT_STATUSES)[number];

export interface ISlot {
  doctor: Types.ObjectId;
  /** Consultation date in Bangladesh time, formatted as YYYY-MM-DD. */
  date: string;
  /** 24-hour start time, formatted as HH:mm (Asia/Dhaka). */
  startTime: string;
  /** 24-hour end time, formatted as HH:mm (Asia/Dhaka). */
  endTime: string;
  consultationFee: number;
  mode: SlotMode;
  status: SlotStatus;
  /** Set while a patient is completing payment for this slot. */
  heldBy?: Types.ObjectId | null;
  /** Random token that identifies the current hold, so only its owner can release it. */
  lockToken?: string | null;
  lockExpiresAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type SlotDocument = HydratedDocument<ISlot>;

const slotSchema = new Schema<ISlot>(
  {
    doctor: { type: Schema.Types.ObjectId, ref: "Doctor", required: true },
    date: { type: String, required: true },
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
    consultationFee: { type: Number, required: true, min: 0, max: 1_000_000 },
    mode: { type: String, enum: SLOT_MODES, required: true },
    status: {
      type: String,
      enum: SLOT_STATUSES,
      default: "available",
      required: true,
    },
    heldBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    lockToken: { type: String, default: null },
    lockExpiresAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// A doctor cannot have two slots starting at the exact same minute on a date.
slotSchema.index({ doctor: 1, date: 1, startTime: 1 }, { unique: true });
// Fast lookup of a doctor's upcoming published slots.
slotSchema.index({ doctor: 1, date: 1, status: 1 });
// Used when releasing expired holds.
slotSchema.index({ status: 1, lockExpiresAt: 1 });

export const Slot: Model<ISlot> =
  (mongoose.models.Slot as Model<ISlot> | undefined) ??
  mongoose.model<ISlot>("Slot", slotSchema);
