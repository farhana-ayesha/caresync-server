import mongoose, { Schema, type HydratedDocument, type Model } from "mongoose";

export interface IDepartment {
  name: string;
  slug: string;
  description: string;
  /** Short key the frontend maps to an icon (e.g. "heart-pulse"). */
  icon: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type DepartmentDocument = HydratedDocument<IDepartment>;

const departmentSchema = new Schema<IDepartment>(
  {
    name: { type: String, required: true, trim: true, unique: true, maxlength: 80 },
    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      unique: true,
      maxlength: 80,
    },
    description: { type: String, required: true, trim: true, maxlength: 400 },
    icon: { type: String, default: "stethoscope", trim: true, maxlength: 40 },
    sortOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Department: Model<IDepartment> =
  (mongoose.models.Department as Model<IDepartment> | undefined) ??
  mongoose.model<IDepartment>("Department", departmentSchema);

/** The six departments every CareSync install starts with. */
export const DEFAULT_DEPARTMENTS: Array<{
  name: string;
  slug: string;
  description: string;
  icon: string;
  sortOrder: number;
}> = [
  {
    name: "Cardiology",
    slug: "cardiology",
    description:
      "Heart and blood vessel care, from high blood pressure and chest pain to long-term cardiac follow-up.",
    icon: "heart-pulse",
    sortOrder: 1,
  },
  {
    name: "Neurology",
    slug: "neurology",
    description:
      "Diagnosis and management of headaches, migraines, seizures, dizziness and other nervous system conditions.",
    icon: "brain",
    sortOrder: 2,
  },
  {
    name: "Pediatrics",
    slug: "pediatrics",
    description:
      "Preventive care, growth monitoring, vaccinations and treatment of childhood illnesses from newborns to teenagers.",
    icon: "baby",
    sortOrder: 3,
  },
  {
    name: "Dermatology",
    slug: "dermatology",
    description:
      "Care for skin, hair and nail conditions including acne, eczema, allergies, fungal infections and hair loss.",
    icon: "sparkles",
    sortOrder: 4,
  },
  {
    name: "Orthopedics",
    slug: "orthopedics",
    description:
      "Bone, joint and muscle care for fractures, back pain, arthritis, sports injuries and rehabilitation.",
    icon: "bone",
    sortOrder: 5,
  },
  {
    name: "General Medicine",
    slug: "general-medicine",
    description:
      "Everyday health concerns, fever and infections, chronic disease follow-up and preventive health check-ups.",
    icon: "stethoscope",
    sortOrder: 6,
  },
];
