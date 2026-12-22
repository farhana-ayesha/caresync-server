import type { VerificationStatus } from "../models/doctor.model.js";

/** The operator's own doctor profile, including verification progress. */
export interface OperatorDoctorProfile {
  id: string;
  userId: string;
  doctorName: string;
  department: {
    id: string;
    name: string;
    slug: string;
  };
  specialization: string;
  qualifications: string;
  experienceYears: number;
  licenseNumber: string;
  licenseDocumentUrl: string | null;
  clinicName: string;
  clinicAddress: string;
  city: string;
  area: string | null;
  consultationFee: number;
  ratingAverage: number;
  ratingCount: number;
  verificationStatus: VerificationStatus;
  verificationNote: string | null;
  verifiedBadge: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Body of PUT /api/operator/profile. */
export interface OperatorDoctorProfileInput {
  departmentId: string;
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
}
