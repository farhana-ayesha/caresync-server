import type { Types } from "mongoose";
import type { PublicDoctor } from "../types/catalog.js";

interface PopulatedRef {
  _id: Types.ObjectId;
  name?: string;
  slug?: string;
  profileImage?: string;
}

interface DoctorLike {
  _id: Types.ObjectId;
  user?: PopulatedRef | Types.ObjectId | null;
  doctorName: string;
  department?: PopulatedRef | Types.ObjectId | null;
  specialization: string;
  qualifications: string;
  experienceYears: number;
  licenseNumber: string;
  clinicName: string;
  clinicAddress: string;
  city: string;
  area?: string;
  consultationFee: number;
  ratingAverage: number;
  ratingCount: number;
  verifiedBadge: boolean;
  createdAt: Date;
}

/**
 * Converts a doctor document (with `user` and `department` populated) into the
 * safe public shape. Internal fields such as verification notes and license
 * document URLs are never included.
 */
export function toPublicDoctor(doctor: DoctorLike): PublicDoctor {
  const user = doctor.user as PopulatedRef | null | undefined;
  const department = doctor.department as PopulatedRef | null | undefined;

  return {
    id: doctor._id.toString(),
    name: doctor.doctorName,
    profileImage: user?.profileImage ?? null,
    department: {
      id: department?._id?.toString() ?? "",
      name: department?.name ?? "",
      slug: department?.slug ?? "",
    },
    specialization: doctor.specialization,
    qualifications: doctor.qualifications,
    experienceYears: doctor.experienceYears,
    licenseNumber: doctor.licenseNumber,
    clinicName: doctor.clinicName,
    clinicAddress: doctor.clinicAddress,
    city: doctor.city,
    area: doctor.area ?? null,
    consultationFee: doctor.consultationFee,
    ratingAverage: Math.round(doctor.ratingAverage * 10) / 10,
    ratingCount: doctor.ratingCount,
    verifiedBadge: doctor.verifiedBadge,
    createdAt: doctor.createdAt.toISOString(),
  };
}

export const DOCTOR_PUBLIC_POPULATE = [
  { path: "user", select: "name profileImage" },
  { path: "department", select: "name slug" },
];
