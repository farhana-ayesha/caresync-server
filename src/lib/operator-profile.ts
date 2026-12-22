import { Types } from "mongoose";
import type { OperatorDoctorProfile } from "../types/operator.js";

interface PopulatedDepartmentRef {
  _id: Types.ObjectId;
  name?: string;
  slug?: string;
}

export interface DoctorProfileLike {
  _id: Types.ObjectId;
  user: Types.ObjectId | { _id: Types.ObjectId };
  doctorName: string;
  department?: PopulatedDepartmentRef | Types.ObjectId | null;
  specialization: string;
  qualifications: string;
  experienceYears: number;
  licenseNumber: string;
  licenseDocumentUrl?: string | null;
  clinicName: string;
  clinicAddress: string;
  city: string;
  area?: string | null;
  consultationFee: number;
  ratingAverage: number;
  ratingCount: number;
  verificationStatus: OperatorDoctorProfile["verificationStatus"];
  verificationNote?: string | null;
  verifiedBadge: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** Populate the department summary shown on the operator's profile form. */
export const OPERATOR_PROFILE_POPULATE = [
  { path: "department", select: "name slug" },
];

/**
 * Converts a doctor document (with `department` populated) into the operator's
 * own profile shape. Only ever returned to the operator who owns it.
 */
export function toOperatorDoctorProfile(
  doctor: DoctorProfileLike
): OperatorDoctorProfile {
  const department =
    doctor.department && "name" in doctor.department
      ? (doctor.department as PopulatedDepartmentRef)
      : null;
  const userId =
    doctor.user instanceof Types.ObjectId
      ? doctor.user.toString()
      : doctor.user._id.toString();

  return {
    id: doctor._id.toString(),
    userId,
    doctorName: doctor.doctorName,
    department: {
      id: department?._id.toString() ?? "",
      name: department?.name ?? "",
      slug: department?.slug ?? "",
    },
    specialization: doctor.specialization,
    qualifications: doctor.qualifications,
    experienceYears: doctor.experienceYears,
    licenseNumber: doctor.licenseNumber,
    licenseDocumentUrl: doctor.licenseDocumentUrl ?? null,
    clinicName: doctor.clinicName,
    clinicAddress: doctor.clinicAddress,
    city: doctor.city,
    area: doctor.area ?? null,
    consultationFee: doctor.consultationFee,
    ratingAverage: Math.round(doctor.ratingAverage * 10) / 10,
    ratingCount: doctor.ratingCount,
    verificationStatus: doctor.verificationStatus,
    verificationNote: doctor.verificationNote ?? null,
    verifiedBadge: doctor.verifiedBadge,
    createdAt: doctor.createdAt.toISOString(),
    updatedAt: doctor.updatedAt.toISOString(),
  };
}
