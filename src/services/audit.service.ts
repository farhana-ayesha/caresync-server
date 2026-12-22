import { AuditLog } from "../models/audit-log.model.js";
import type { Role } from "../types/auth.js";

/** Dotted action names recorded in the audit log. */
export const AUDIT_ACTIONS = {
  paymentViewed: "payment.viewed",
  paymentReceiptDownloaded: "payment.receipt.downloaded",
  doctorVerificationApproved: "doctor.verification.approved",
  doctorVerificationRejected: "doctor.verification.rejected",
  doctorBadgeUpdated: "doctor.badge.updated",
  userSuspended: "user.suspended",
  userReactivated: "user.reactivated",
  userRoleUpdated: "user.role.updated",
} as const;

export interface WriteAuditLogInput {
  actorId: string;
  actorRole: Role;
  action: string;
  entityType: string;
  entityId: string;
  /** Non-clinical context only, e.g. transaction or receipt number. */
  metadata?: Record<string, unknown>;
  ip?: string | null;
  userAgent?: string | null;
}

/**
 * Records a sensitive oversight action. Kept as a small helper so later
 * modules (admin management, clinical access grants) can reuse the same log.
 */
export async function writeAuditLog(input: WriteAuditLogInput): Promise<void> {
  await AuditLog.create({
    actor: input.actorId,
    actorRole: input.actorRole,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    metadata: input.metadata ?? {},
    ip: input.ip ?? null,
    userAgent: input.userAgent ? input.userAgent.slice(0, 300) : null,
  });
}
