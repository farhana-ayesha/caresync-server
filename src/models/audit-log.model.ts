import mongoose, { Schema, type HydratedDocument, type Model, type Types } from "mongoose";
import { ROLES, type Role } from "../types/auth.js";

/**
 * Immutable record of sensitive oversight actions (for example an admin
 * viewing a payment record or downloading a receipt). Written by the
 * `writeAuditLog` helper in `services/audit.service.ts`.
 */
export interface IAuditLog {
  actor: Types.ObjectId;
  actorRole: Role;
  /** Dotted action name, e.g. "payment.receipt.downloaded". */
  action: string;
  /** Collection/entity type the action targeted, e.g. "payment". */
  entityType: string;
  entityId: Types.ObjectId;
  /** Small, non-clinical context (transaction id, receipt number, ...). */
  metadata: Record<string, unknown>;
  ip?: string | null;
  userAgent?: string | null;
  createdAt: Date;
}

export type AuditLogDocument = HydratedDocument<IAuditLog>;

const auditLogSchema = new Schema<IAuditLog>(
  {
    actor: { type: Schema.Types.ObjectId, ref: "User", required: true },
    actorRole: { type: String, enum: ROLES, required: true },
    action: { type: String, required: true, trim: true, maxlength: 80 },
    entityType: { type: String, required: true, trim: true, maxlength: 60 },
    entityId: { type: Schema.Types.ObjectId, required: true },
    metadata: { type: Schema.Types.Mixed, default: {} },
    ip: { type: String, default: null },
    userAgent: { type: String, default: null, maxlength: 300 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// Look up everything that happened to one entity, or by one actor, newest first.
auditLogSchema.index({ entityType: 1, entityId: 1, createdAt: -1 });
auditLogSchema.index({ actor: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ createdAt: -1 });

export const AuditLog: Model<IAuditLog> =
  (mongoose.models.AuditLog as Model<IAuditLog> | undefined) ??
  mongoose.model<IAuditLog>("AuditLog", auditLogSchema);
