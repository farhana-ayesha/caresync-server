import type { Role } from "./auth.js";
import type { PublicPayment } from "./payment.js";
import type { VerificationStatus } from "../models/doctor.model.js";

/** Doctor record shown in the admin verification & management queue. */
export interface AdminDoctorSummary {
  id: string;
  userId: string;
  doctorName: string;
  owner: {
    name: string;
    email: string;
    profileImage: string | null;
    isSuspended: boolean;
  };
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

/** Account record shown in the admin user management table. */
export interface AdminUserSummary {
  id: string;
  name: string;
  email: string;
  role: Role;
  provider: "credentials" | "google";
  phone: string | null;
  profileImage: string | null;
  isSuspended: boolean;
  isComplianceAdmin: boolean;
  hasDoctorProfile: boolean;
  createdAt: string;
}

export interface AdminOverviewUsers {
  total: number;
  patients: number;
  operators: number;
  admins: number;
  suspended: number;
}

export interface AdminOverviewDoctors {
  total: number;
  approved: number;
  pending: number;
  rejected: number;
  incomplete: number;
  suspended: number;
}

export interface AdminOverviewAppointments {
  total: number;
  active: number;
  completed: number;
  cancelled: number;
}

export interface AdminMonthlyRevenue {
  /** Consultation month formatted as YYYY-MM. */
  month: string;
  revenue: number;
  appointments: number;
}

export interface AdminSpecialtyStat {
  departmentId: string;
  name: string;
  slug: string;
  doctors: number;
  approvedDoctors: number;
  appointments: number;
  revenue: number;
}

/** Platform-wide analytics shown at the top of the admin dashboard. */
export interface AdminOverview {
  users: AdminOverviewUsers;
  doctors: AdminOverviewDoctors;
  appointments: AdminOverviewAppointments;
  /** Sum of fees for paid, non-cancelled appointments across the platform. */
  totalRevenue: number;
  paidPayments: number;
  monthlyRevenue: AdminMonthlyRevenue[];
  topSpecialties: AdminSpecialtyStat[];
}

/** One entry from the admin audit trail (payment views, verifications...). */
export interface AdminAuditLogEntry {
  id: string;
  actor: {
    id: string;
    name: string;
    email: string;
  } | null;
  actorRole: Role;
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown>;
  ip: string | null;
  createdAt: string;
}

/** Admin payment audit row: payment plus non-clinical patient summary. */
export type AdminPaymentRecord = PublicPayment & {
  patient: { id: string; name: string; email: string };
};
