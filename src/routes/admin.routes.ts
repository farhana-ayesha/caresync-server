import { Router, type Request } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import {
  AppError,
  buildPaginationMeta,
  sendSuccess,
} from "../lib/api-response.js";
import { emptyToUndefined, paginationQuerySchema } from "../lib/query.js";
import { escapeRegex } from "../lib/regex.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import {
  Doctor,
  VERIFICATION_STATUSES,
} from "../models/doctor.model.js";
import { PAYMENT_RECORD_STATUSES } from "../models/payment.model.js";
import { User } from "../models/user.model.js";
import {
  ADMIN_DOCTOR_POPULATE,
  changeUserRole,
  getAdminOverview,
  listAdminPayments,
  listAuditLogs,
  reviewDoctorProfile,
  setDoctorVerifiedBadge,
  setUserSuspension,
  toAdminDoctorSummary,
  toAdminUserSummary,
  type AdminDoctorLike,
  type AuditMeta,
} from "../services/admin.service.js";
import { expireStaleAppointments } from "../services/appointment.service.js";

export const adminRouter = Router();

// Every admin endpoint requires a logged-in administrator (Challenge 3).
adminRouter.use(requireAuth, requireRole("admin"));

function clientMeta(req: Request): AuditMeta {
  return {
    ip: req.ip ?? null,
    userAgent: req.get("user-agent") ?? null,
  };
}

function parseAdminTargetId(
  value: unknown,
  code: string,
  message: string
): string {
  if (typeof value !== "string" || !mongoose.isValidObjectId(value)) {
    throw new AppError(404, message, code);
  }
  return value;
}

// ---------------------------------------------------------------------------
// Global overview analytics
// ---------------------------------------------------------------------------

// GET /api/admin/overview — platform revenue, users, appointments, top specialties.
adminRouter.get("/overview", async (_req, res) => {
  const overview = await getAdminOverview();
  return sendSuccess(res, {
    message: "Platform overview fetched",
    data: overview,
  });
});

// ---------------------------------------------------------------------------
// Doctor verification & management
// ---------------------------------------------------------------------------

const listDoctorsQuerySchema = paginationQuerySchema.extend({
  status: z.preprocess(
    emptyToUndefined,
    z
      .enum(VERIFICATION_STATUSES, { error: "Unknown verification status" })
      .optional()
  ),
  q: z.preprocess(
    emptyToUndefined,
    z.string().trim().max(100, "Search text is too long").optional()
  ),
});

// GET /api/admin/doctors — doctor profiles with license documents and owner info.
adminRouter.get("/doctors", async (req, res) => {
  const query = listDoctorsQuerySchema.parse(req.query);
  const filter: Record<string, unknown> = {};
  if (query.status) filter.verificationStatus = query.status;
  if (query.q) {
    const pattern = new RegExp(escapeRegex(query.q), "i");
    filter.$or = [
      { doctorName: pattern },
      { specialization: pattern },
      { licenseNumber: pattern },
      { clinicName: pattern },
      { city: pattern },
    ];
  }

  const skip = (query.page - 1) * query.limit;
  const [doctors, total] = await Promise.all([
    Doctor.find(filter)
      .sort({ updatedAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .populate(ADMIN_DOCTOR_POPULATE),
    Doctor.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: "Doctors fetched",
    data: doctors.map((doctor) =>
      toAdminDoctorSummary(doctor as unknown as AdminDoctorLike)
    ),
    meta: buildPaginationMeta(query.page, query.limit, total),
  });
});

const verificationSchema = z
  .object({
    action: z.enum(["approve", "reject"], {
      error: "Action must be approve or reject",
    }),
    note: z
      .string()
      .trim()
      .max(500, "Note must be at most 500 characters")
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (data.action === "reject" && (!data.note || data.note.length < 3)) {
      ctx.addIssue({
        code: "custom",
        path: ["note"],
        message: "Add a short reason for rejecting this application",
      });
    }
  });

// PATCH /api/admin/doctors/:id/verification — approve or reject a doctor listing.
adminRouter.patch("/doctors/:id/verification", async (req, res) => {
  const doctorId = parseAdminTargetId(
    req.params.id,
    "DOCTOR_NOT_FOUND",
    "Doctor profile not found"
  );
  const input = verificationSchema.parse(req.body);
  const doctor = await reviewDoctorProfile({
    adminId: req.auth!.userId,
    doctorId,
    action: input.action,
    note: input.note,
    meta: clientMeta(req),
  });

  return sendSuccess(res, {
    message:
      input.action === "approve"
        ? "Doctor approved and published in the catalog"
        : "Doctor application rejected",
    data: doctor,
  });
});

const badgeSchema = z.object({
  verifiedBadge: z.boolean({ error: "verifiedBadge must be true or false" }),
});

// PATCH /api/admin/doctors/:id/badge — toggle the specialist verification badge.
adminRouter.patch("/doctors/:id/badge", async (req, res) => {
  const doctorId = parseAdminTargetId(
    req.params.id,
    "DOCTOR_NOT_FOUND",
    "Doctor profile not found"
  );
  const input = badgeSchema.parse(req.body);
  const doctor = await setDoctorVerifiedBadge({
    adminId: req.auth!.userId,
    doctorId,
    verifiedBadge: input.verifiedBadge,
    meta: clientMeta(req),
  });

  return sendSuccess(res, {
    message: input.verifiedBadge
      ? "Verification badge enabled"
      : "Verification badge removed",
    data: doctor,
  });
});

// ---------------------------------------------------------------------------
// User & role management
// ---------------------------------------------------------------------------

const listUsersQuerySchema = paginationQuerySchema.extend({
  role: z.preprocess(
    emptyToUndefined,
    z.enum(["user", "operator", "admin"], { error: "Unknown role" }).optional()
  ),
  status: z.preprocess(
    emptyToUndefined,
    z.enum(["active", "suspended"], { error: "Unknown account status" }).optional()
  ),
  q: z.preprocess(
    emptyToUndefined,
    z.string().trim().max(100, "Search text is too long").optional()
  ),
});

// GET /api/admin/users — all platform accounts, filterable by role/status/search.
adminRouter.get("/users", async (req, res) => {
  const query = listUsersQuerySchema.parse(req.query);
  const filter: Record<string, unknown> = {};
  if (query.role) filter.role = query.role;
  if (query.status) filter.isSuspended = query.status === "suspended";
  if (query.q) {
    const pattern = new RegExp(escapeRegex(query.q), "i");
    filter.$or = [{ name: pattern }, { email: pattern }];
  }

  const skip = (query.page - 1) * query.limit;
  const [users, total] = await Promise.all([
    User.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit),
    User.countDocuments(filter),
  ]);

  const doctorOwnerIds = await Doctor.find({
    user: { $in: users.map((user) => user._id) },
  }).distinct("user");
  const ownersWithProfile = new Set(doctorOwnerIds.map((id) => String(id)));

  return sendSuccess(res, {
    message: "Users fetched",
    data: users.map((user) =>
      toAdminUserSummary(user, ownersWithProfile.has(user._id.toString()))
    ),
    meta: buildPaginationMeta(query.page, query.limit, total),
  });
});

const roleSchema = z.object({
  role: z.enum(["user", "operator"], {
    error: "Role must be patient (user) or operator",
  }),
});

// PATCH /api/admin/users/:id/role — promote a patient to operator or back.
adminRouter.patch("/users/:id/role", async (req, res) => {
  const userId = parseAdminTargetId(
    req.params.id,
    "USER_NOT_FOUND",
    "User account not found"
  );
  const input = roleSchema.parse(req.body);
  const user = await changeUserRole({
    adminId: req.auth!.userId,
    userId,
    role: input.role,
    meta: clientMeta(req),
  });

  return sendSuccess(res, {
    message:
      input.role === "operator"
        ? "Account role updated to operator"
        : "Account role updated to patient",
    data: user,
  });
});

const suspensionSchema = z
  .object({
    suspended: z.boolean({ error: "suspended must be true or false" }),
    reason: z
      .string()
      .trim()
      .max(300, "Reason must be at most 300 characters")
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (data.suspended && (!data.reason || data.reason.length < 3)) {
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "Add a short reason for suspending this account",
      });
    }
  });

// PATCH /api/admin/users/:id/suspension — suspend or reactivate an account.
adminRouter.patch("/users/:id/suspension", async (req, res) => {
  const userId = parseAdminTargetId(
    req.params.id,
    "USER_NOT_FOUND",
    "User account not found"
  );
  const input = suspensionSchema.parse(req.body);
  const user = await setUserSuspension({
    adminId: req.auth!.userId,
    userId,
    suspended: input.suspended,
    reason: input.reason,
    meta: clientMeta(req),
  });

  return sendSuccess(res, {
    message: input.suspended
      ? "Account suspended"
      : "Account reactivated",
    data: user,
  });
});

// ---------------------------------------------------------------------------
// Transaction audit & oversight trail
// ---------------------------------------------------------------------------

const listPaymentsQuerySchema = paginationQuerySchema.extend({
  status: z.preprocess(
    emptyToUndefined,
    z
      .enum(PAYMENT_RECORD_STATUSES, { error: "Unknown payment status" })
      .optional()
  ),
  q: z.preprocess(
    emptyToUndefined,
    z.string().trim().max(100, "Search text is too long").optional()
  ),
});

// GET /api/admin/payments — every payment record (non-clinical fields only).
adminRouter.get("/payments", async (req, res) => {
  const query = listPaymentsQuerySchema.parse(req.query);
  await expireStaleAppointments();

  const { payments, total } = await listAdminPayments({
    page: query.page,
    limit: query.limit,
    status: query.status,
    q: query.q,
  });

  return sendSuccess(res, {
    message: "Payments fetched",
    data: payments,
    meta: buildPaginationMeta(query.page, query.limit, total),
  });
});

// GET /api/admin/audit-logs — recent oversight actions (payment views,
// receipts, verifications, suspensions, role changes), newest first.
adminRouter.get("/audit-logs", async (req, res) => {
  const query = paginationQuerySchema.parse(req.query);
  const { logs, total } = await listAuditLogs({
    page: query.page,
    limit: query.limit,
  });

  return sendSuccess(res, {
    message: "Audit logs fetched",
    data: logs,
    meta: buildPaginationMeta(query.page, query.limit, total),
  });
});
