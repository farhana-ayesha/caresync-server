import mongoose, { Schema, type HydratedDocument, type Model, type Types } from "mongoose";

export const VERIFICATION_STATUSES = [
  "incomplete",
  "pending",
  "approved",
  "rejected",
] as const;

export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export interface IDoctor {
  /** The operator user account that owns this professional profile. */
  user: Types.ObjectId;
  /** Copy of the user's name so doctor search can run in a single query. */
  doctorName: string;
  department: Types.ObjectId;
  specialization: string;
  qualifications: string;
  experienceYears: number;
  licenseNumber: string;
  licenseDocumentUrl?: string;
  clinicName: string;
  clinicAddress: string;
  city: string;
  area?: string;
  consultationFee: number;
  ratingAverage: number;
  ratingCount: number;
  verificationStatus: VerificationStatus;
  verificationNote?: string;
  verifiedBadge: boolean;
  /**
   * Mirrors `User.isSuspended` for the owning operator so public catalog
   * queries can hide a suspended doctor's listing with a simple filter.
   */
  ownerSuspended: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type DoctorDocument = HydratedDocument<IDoctor>;

const doctorSchema = new Schema<IDoctor>(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    doctorName: { type: String, required: true, trim: true, maxlength: 120 },
    department: {
      type: Schema.Types.ObjectId,
      ref: "Department",
      required: true,
    },
    specialization: { type: String, required: true, trim: true, maxlength: 120 },
    qualifications: { type: String, required: true, trim: true, maxlength: 300 },
    experienceYears: { type: Number, required: true, min: 0, max: 70, default: 0 },
    licenseNumber: { type: String, required: true, trim: true, maxlength: 60 },
    licenseDocumentUrl: { type: String, trim: true },
    clinicName: { type: String, required: true, trim: true, maxlength: 140 },
    clinicAddress: { type: String, required: true, trim: true, maxlength: 300 },
    city: { type: String, required: true, trim: true, maxlength: 80 },
    area: { type: String, trim: true, maxlength: 120 },
    consultationFee: { type: Number, required: true, min: 0, max: 1_000_000 },
    ratingAverage: { type: Number, default: 0, min: 0, max: 5 },
    ratingCount: { type: Number, default: 0, min: 0 },
    verificationStatus: {
      type: String,
      enum: VERIFICATION_STATUSES,
      default: "incomplete",
      required: true,
    },
    verificationNote: { type: String, trim: true, maxlength: 500 },
    verifiedBadge: { type: Boolean, default: false },
    ownerSuspended: { type: Boolean, default: false },
  },
  { timestamps: true }
);

// Indexes that back the public catalog filters and sorting.
doctorSchema.index({ verificationStatus: 1, department: 1, consultationFee: 1 });
doctorSchema.index({ verificationStatus: 1, ratingAverage: -1 });
doctorSchema.index({ verificationStatus: 1, city: 1 });
doctorSchema.index({ doctorName: 1 });

export const Doctor: Model<IDoctor> =
  (mongoose.models.Doctor as Model<IDoctor> | undefined) ??
  mongoose.model<IDoctor>("Doctor", doctorSchema);
