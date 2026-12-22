import type { Types } from "mongoose";
import { AppError } from "../lib/api-response.js";
import { PAYMENT_POPULATE, toPublicPayment } from "../lib/payments.js";
import { Appointment } from "../models/appointment.model.js";
import { AuditLog } from "../models/audit-log.model.js";
import { Doctor } from "../models/doctor.model.js";
import { Payment } from "../models/payment.model.js";
import { User, type UserDocument } from "../models/user.model.js";
import type {
  AdminAuditLogEntry,
  AdminDoctorSummary,
  AdminOverview,
  AdminPaymentRecord,
  AdminSpecialtyStat,
  AdminUserSummary,
} from "../types/admin.js";
import type { Role } from "../types/auth.js";
import { AUDIT_ACTIONS, writeAuditLog } from "./audit.service.js";

/** Non-clinical request context recorded on audit log entries. */
export interface AuditMeta {
  ip?: string | null;
  userAgent?: string | null;
}

/** Populate the owner account and department for admin doctor records. */
export const ADMIN_DOCTOR_POPULATE = [
  { path: "user", select: "name email isSuspended profileImage" },
  { path: "department", select: "name slug" },
];

interface PopulatedUserRef {
  _id: Types.ObjectId;
  name?: string;
  email?: string;
  isSuspended?: boolean;
  profileImage?: string | null;
}

interface PopulatedDepartmentRef {
  _id: Types.ObjectId;
  name?: string;
  slug?: string;
}

export interface AdminDoctorLike {
  _id: Types.ObjectId;
  user?: PopulatedUserRef | Types.ObjectId | null;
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
  verificationStatus: AdminDoctorSummary["verificationStatus"];
  verificationNote?: string | null;
  verifiedBadge: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function isPopulated<T extends object>(
  value: T | Types.ObjectId | null | undefined
): value is T {
  return (
    typeof value === "object" &&
    value !== null &&
    "_id" in value
  );
}

/** Converts a populated doctor document into the admin queue shape. */
export function toAdminDoctorSummary(doctor: AdminDoctorLike): AdminDoctorSummary {
  const owner = isPopulated(doctor.user) ? doctor.user : null;
  const department = isPopulated(doctor.department) ? doctor.department : null;

  return {
    id: doctor._id.toString(),
    userId: owner?._id.toString() ?? "",
    doctorName: doctor.doctorName,
    owner: {
      name: owner?.name ?? "",
      email: owner?.email ?? "",
      profileImage: owner?.profileImage ?? null,
      isSuspended: owner?.isSuspended ?? false,
    },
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

/** Converts a user document into the admin user-management shape. */
export function toAdminUserSummary(
  user: UserDocument,
  hasDoctorProfile: boolean
): AdminUserSummary {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    provider: user.provider,
    phone: user.phone ?? null,
    profileImage: user.profileImage ?? null,
    isSuspended: user.isSuspended,
    isComplianceAdmin: user.isComplianceAdmin,
    hasDoctorProfile,
    createdAt: user.createdAt.toISOString(),
  };
}

/** Loads one doctor record with the admin populate config. */
export async function loadAdminDoctor(
  doctorId: string
): Promise<AdminDoctorSummary | null> {
  const doctor = await Doctor.findById(doctorId).populate(ADMIN_DOCTOR_POPULATE);
  return doctor
    ? toAdminDoctorSummary(doctor as unknown as AdminDoctorLike)
    : null;
}

interface UserAggregateRow {
  _id: Role;
  count: number;
  suspended: number;
}

interface DoctorAggregateRow {
  total: number;
  approved: number;
  pending: number;
  rejected: number;
  incomplete: number;
  suspended: number;
}

interface AppointmentAggregateRow {
  total: number;
  active: number;
  completed: number;
  cancelled: number;
  revenue: number;
}

interface MonthlyRevenueRow {
  month: string;
  revenue: number;
  appointments: number;
}

interface SpecialtyDoctorRow {
  departmentId: string;
  name: string;
  slug: string;
  doctors: number;
  approvedDoctors: number;
}

interface SpecialtyAppointmentRow {
  departmentId: string;
  appointments: number;
  revenue: number;
}

/**
 * Platform-wide admin analytics built with MongoDB aggregation pipelines:
 * user counts by role, doctor verification funnel, appointment totals,
 * monthly revenue and top specialties by booking volume and earnings.
 * Revenue only counts paid, non-cancelled appointments.
 */
export async function getAdminOverview(): Promise<AdminOverview> {
  const [
    userRows,
    doctorRows,
    appointmentRows,
    paidPaymentRows,
    monthlyRows,
    specialtyDoctorRows,
    specialtyAppointmentRows,
  ] = await Promise.all([
    User.aggregate<UserAggregateRow>([
      {
        $group: {
          _id: "$role",
          count: { $sum: 1 },
          suspended: { $sum: { $cond: ["$isSuspended", 1, 0] } },
        },
      },
    ]),
    Doctor.aggregate<DoctorAggregateRow>([
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          approved: {
            $sum: {
              $cond: [{ $eq: ["$verificationStatus", "approved"] }, 1, 0],
            },
          },
          pending: {
            $sum: {
              $cond: [{ $eq: ["$verificationStatus", "pending"] }, 1, 0],
            },
          },
          rejected: {
            $sum: {
              $cond: [{ $eq: ["$verificationStatus", "rejected"] }, 1, 0],
            },
          },
          incomplete: {
            $sum: {
              $cond: [{ $eq: ["$verificationStatus", "incomplete"] }, 1, 0],
            },
          },
          suspended: { $sum: { $cond: ["$ownerSuspended", 1, 0] } },
        },
      },
    ]),
    Appointment.aggregate<AppointmentAggregateRow>([
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          active: {
            $sum: {
              $cond: [
                {
                  $in: ["$status", ["pending", "confirmed", "in-progress"]],
                },
                1,
                0,
              ],
            },
          },
          completed: {
            $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] },
          },
          cancelled: {
            $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0] },
          },
          revenue: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$paymentStatus", "paid"] },
                    { $ne: ["$status", "cancelled"] },
                  ],
                },
                "$fee",
                0,
              ],
            },
          },
        },
      },
    ]),
    Payment.aggregate<{ _id: null; count: number }>([
      { $match: { status: "paid" } },
      { $group: { _id: null, count: { $sum: 1 } } },
    ]),
    Appointment.aggregate<MonthlyRevenueRow>([
      {
        $match: {
          paymentStatus: "paid",
          status: { $ne: "cancelled" },
        },
      },
      {
        $group: {
          _id: { $substrBytes: ["$date", 0, 7] },
          revenue: { $sum: "$fee" },
          appointments: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
      {
        $project: {
          _id: 0,
          month: "$_id",
          revenue: { $round: ["$revenue", 2] },
          appointments: 1,
        },
      },
    ]),
    Doctor.aggregate<SpecialtyDoctorRow>([
      {
        $group: {
          _id: "$department",
          doctors: { $sum: 1 },
          approvedDoctors: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$verificationStatus", "approved"] },
                    { $ne: ["$ownerSuspended", true] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
      {
        $lookup: {
          from: "departments",
          localField: "_id",
          foreignField: "_id",
          as: "department",
        },
      },
      { $unwind: "$department" },
      {
        $project: {
          _id: 0,
          departmentId: { $toString: "$_id" },
          name: "$department.name",
          slug: "$department.slug",
          doctors: 1,
          approvedDoctors: 1,
        },
      },
    ]),
    Appointment.aggregate<SpecialtyAppointmentRow>([
      { $match: { status: { $ne: "cancelled" } } },
      {
        $lookup: {
          from: "doctors",
          localField: "doctor",
          foreignField: "_id",
          as: "doctorDoc",
        },
      },
      { $unwind: "$doctorDoc" },
      {
        $group: {
          _id: "$doctorDoc.department",
          appointments: { $sum: 1 },
          revenue: {
            $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$fee", 0] },
          },
        },
      },
      {
        $project: {
          _id: 0,
          departmentId: { $toString: "$_id" },
          appointments: 1,
          revenue: { $round: ["$revenue", 2] },
        },
      },
    ]),
  ]);

  const users = {
    total: 0,
    patients: 0,
    operators: 0,
    admins: 0,
    suspended: 0,
  };
  for (const row of userRows) {
    users.total += row.count;
    users.suspended += row.suspended;
    if (row._id === "user") users.patients = row.count;
    if (row._id === "operator") users.operators = row.count;
    if (row._id === "admin") users.admins = row.count;
  }

  const doctorStats = doctorRows[0] ?? {
    total: 0,
    approved: 0,
    pending: 0,
    rejected: 0,
    incomplete: 0,
    suspended: 0,
  };
  const appointmentStats = appointmentRows[0] ?? {
    total: 0,
    active: 0,
    completed: 0,
    cancelled: 0,
    revenue: 0,
  };

  const specialtyStats = new Map(
    specialtyAppointmentRows.map((row) => [row.departmentId, row])
  );
  const topSpecialties: AdminSpecialtyStat[] = specialtyDoctorRows
    .map((row) => {
      const stats = specialtyStats.get(row.departmentId);
      return {
        ...row,
        appointments: stats?.appointments ?? 0,
        revenue: stats?.revenue ?? 0,
      };
    })
    .sort(
      (a, b) =>
        b.appointments - a.appointments ||
        b.doctors - a.doctors ||
        a.name.localeCompare(b.name)
    )
    .slice(0, 5);

  return {
    users,
    doctors: {
      total: doctorStats.total,
      approved: doctorStats.approved,
      pending: doctorStats.pending,
      rejected: doctorStats.rejected,
      incomplete: doctorStats.incomplete,
      suspended: doctorStats.suspended,
    },
    appointments: {
      total: appointmentStats.total,
      active: appointmentStats.active,
      completed: appointmentStats.completed,
      cancelled: appointmentStats.cancelled,
    },
    totalRevenue: Math.round(appointmentStats.revenue * 100) / 100,
    paidPayments: paidPaymentRows[0]?.count ?? 0,
    monthlyRevenue: monthlyRows,
    topSpecialties,
  };
}

/** Throws 404 when an admin action targets a doctor that does not exist. */
async function findDoctorOrThrow(doctorId: string) {
  const doctor = await Doctor.findById(doctorId);
  if (!doctor) {
    throw new AppError(404, "Doctor profile not found", "DOCTOR_NOT_FOUND");
  }
  return doctor;
}

export interface ReviewDoctorInput {
  adminId: string;
  doctorId: string;
  action: "approve" | "reject";
  note?: string;
  meta: AuditMeta;
}

/**
 * Approves or rejects a doctor profile. Approving clears any previous review
 * note and turns on the verification badge; rejecting stores the reason and
 * removes the badge. Suspended owners must be reactivated first.
 */
export async function reviewDoctorProfile(
  input: ReviewDoctorInput
): Promise<AdminDoctorSummary> {
  const doctor = await findDoctorOrThrow(input.doctorId);
  const owner = await User.findById(doctor.user);
  if (owner?.isSuspended) {
    throw new AppError(
      409,
      "This doctor's account is suspended. Reactivate the account before reviewing the profile.",
      "ACCOUNT_SUSPENDED"
    );
  }

  const previousStatus = doctor.verificationStatus;
  if (input.action === "approve") {
    doctor.verificationStatus = "approved";
    doctor.verificationNote = undefined;
    doctor.verifiedBadge = true;
  } else {
    doctor.verificationStatus = "rejected";
    doctor.verificationNote = input.note;
    doctor.verifiedBadge = false;
  }
  await doctor.save();

  await writeAuditLog({
    actorId: input.adminId,
    actorRole: "admin",
    action:
      input.action === "approve"
        ? AUDIT_ACTIONS.doctorVerificationApproved
        : AUDIT_ACTIONS.doctorVerificationRejected,
    entityType: "doctor",
    entityId: doctor._id.toString(),
    metadata: {
      doctorName: doctor.doctorName,
      licenseNumber: doctor.licenseNumber,
      previousStatus,
      ...(input.action === "reject" ? { note: input.note } : {}),
    },
    ...input.meta,
  });

  const updated = await loadAdminDoctor(doctor._id.toString());
  if (!updated) {
    throw new AppError(404, "Doctor profile not found", "DOCTOR_NOT_FOUND");
  }
  return updated;
}

export interface SetDoctorBadgeInput {
  adminId: string;
  doctorId: string;
  verifiedBadge: boolean;
  meta: AuditMeta;
}

/** Turns the specialist verification badge on or off for an approved doctor. */
export async function setDoctorVerifiedBadge(
  input: SetDoctorBadgeInput
): Promise<AdminDoctorSummary> {
  const doctor = await findDoctorOrThrow(input.doctorId);
  if (doctor.verificationStatus !== "approved") {
    throw new AppError(
      409,
      "Approve this doctor before changing their verification badge.",
      "DOCTOR_NOT_APPROVED"
    );
  }

  const previous = doctor.verifiedBadge;
  if (previous !== input.verifiedBadge) {
    doctor.verifiedBadge = input.verifiedBadge;
    await doctor.save();
    await writeAuditLog({
      actorId: input.adminId,
      actorRole: "admin",
      action: AUDIT_ACTIONS.doctorBadgeUpdated,
      entityType: "doctor",
      entityId: doctor._id.toString(),
      metadata: {
        doctorName: doctor.doctorName,
        verifiedBadge: input.verifiedBadge,
        previous,
      },
      ...input.meta,
    });
  }

  const updated = await loadAdminDoctor(doctor._id.toString());
  if (!updated) {
    throw new AppError(404, "Doctor profile not found", "DOCTOR_NOT_FOUND");
  }
  return updated;
}

export interface SetUserSuspensionInput {
  adminId: string;
  userId: string;
  suspended: boolean;
  reason?: string;
  meta: AuditMeta;
}

/**
 * Suspends or reactivates a patient or operator account. Suspending an
 * operator also hides their doctor profile from the public catalog and
 * blocks new bookings through `Doctor.ownerSuspended`.
 */
export async function setUserSuspension(
  input: SetUserSuspensionInput
): Promise<AdminUserSummary> {
  const target = await User.findById(input.userId);
  if (!target) {
    throw new AppError(404, "User account not found", "USER_NOT_FOUND");
  }
  if (target.role === "admin" || target._id.toString() === input.adminId) {
    throw new AppError(
      403,
      "Administrator accounts cannot be suspended from this console.",
      "ADMIN_PROTECTED"
    );
  }

  if (target.isSuspended !== input.suspended) {
    target.isSuspended = input.suspended;
    await target.save();
    await Doctor.updateOne(
      { user: target._id },
      { $set: { ownerSuspended: input.suspended } }
    );
    await writeAuditLog({
      actorId: input.adminId,
      actorRole: "admin",
      action: input.suspended
        ? AUDIT_ACTIONS.userSuspended
        : AUDIT_ACTIONS.userReactivated,
      entityType: "user",
      entityId: target._id.toString(),
      metadata: {
        targetEmail: target.email,
        targetRole: target.role,
        ...(input.reason ? { reason: input.reason } : {}),
      },
      ...input.meta,
    });
  }

  const hasDoctorProfile = await Doctor.exists({ user: target._id });
  return toAdminUserSummary(target, Boolean(hasDoctorProfile));
}

export interface ChangeUserRoleInput {
  adminId: string;
  userId: string;
  role: "user" | "operator";
  meta: AuditMeta;
}

/**
 * Promotes a patient to operator or returns an operator without a doctor
 * profile to patient. Admin accounts are protected, and an operator who
 * already owns a doctor profile keeps the operator role (reject or suspend
 * the listing instead).
 */
export async function changeUserRole(
  input: ChangeUserRoleInput
): Promise<AdminUserSummary> {
  const target = await User.findById(input.userId);
  if (!target) {
    throw new AppError(404, "User account not found", "USER_NOT_FOUND");
  }
  if (target.role === "admin" || target._id.toString() === input.adminId) {
    throw new AppError(
      403,
      "Administrator account roles cannot be changed from this console.",
      "ADMIN_PROTECTED"
    );
  }

  const previousRole = target.role;
  if (previousRole !== input.role) {
    if (previousRole === "operator" && input.role === "user") {
      const hasDoctorProfile = await Doctor.exists({ user: target._id });
      if (hasDoctorProfile) {
        throw new AppError(
          409,
          "This account owns a doctor profile. Keep the operator role and reject or suspend the listing instead.",
          "DOCTOR_PROFILE_EXISTS"
        );
      }
    }
    target.role = input.role;
    await target.save();
    await writeAuditLog({
      actorId: input.adminId,
      actorRole: "admin",
      action: AUDIT_ACTIONS.userRoleUpdated,
      entityType: "user",
      entityId: target._id.toString(),
      metadata: {
        targetEmail: target.email,
        previousRole,
        role: input.role,
      },
      ...input.meta,
    });
  }

  const hasDoctorProfile = await Doctor.exists({ user: target._id });
  return toAdminUserSummary(target, Boolean(hasDoctorProfile));
}

/** Paginated payment records for financial oversight (no clinical data). */
export async function listAdminPayments(options: {
  page: number;
  limit: number;
  status?: string;
  q?: string;
}): Promise<{ payments: AdminPaymentRecord[]; total: number }> {
  const filter: Record<string, unknown> = {};
  if (options.status) filter.status = options.status;
  if (options.q) {
    const escaped = options.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(escaped, "i");
    filter.$or = [{ tranId: pattern }, { receiptNumber: pattern }];
  }

  const skip = (options.page - 1) * options.limit;
  const [payments, total] = await Promise.all([
    Payment.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(options.limit)
      .populate(PAYMENT_POPULATE),
    Payment.countDocuments(filter),
  ]);

  return {
    payments: payments.map(
      (payment) =>
        toPublicPayment(payment, { includePatient: true }) as AdminPaymentRecord
    ),
    total,
  };
}

interface AuditLogLike {
  _id: Types.ObjectId;
  actor?: { _id: Types.ObjectId; name?: string; email?: string } | null;
  actorRole: Role;
  action: string;
  entityType: string;
  entityId: Types.ObjectId;
  metadata?: Record<string, unknown>;
  ip?: string | null;
  createdAt: Date;
}

/** Newest audit-log entries for the admin oversight trail. */
export async function listAuditLogs(options: {
  page: number;
  limit: number;
}): Promise<{ logs: AdminAuditLogEntry[]; total: number }> {
  const skip = (options.page - 1) * options.limit;
  const [logs, total] = await Promise.all([
    AuditLog.find()
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(options.limit)
      .populate("actor", "name email"),
    AuditLog.countDocuments(),
  ]);

  return {
    logs: logs.map((raw) => {
      const log = raw as unknown as AuditLogLike;
      const actor = log.actor && "_id" in log.actor ? log.actor : null;
      return {
        id: log._id.toString(),
        actor: actor
          ? {
              id: actor._id.toString(),
              name: actor.name ?? "",
              email: actor.email ?? "",
            }
          : null,
        actorRole: log.actorRole,
        action: log.action,
        entityType: log.entityType,
        entityId: log.entityId.toString(),
        metadata: log.metadata ?? {},
        ip: log.ip ?? null,
        createdAt: log.createdAt.toISOString(),
      };
    }),
    total,
  };
}
