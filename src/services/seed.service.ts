import { hashPassword, passwordSchema } from "../lib/password.js";
import {
  DEFAULT_DEPARTMENTS,
  Department,
} from "../models/department.model.js";
import { User } from "../models/user.model.js";

export interface DepartmentSeedResult {
  created: number;
  updated: number;
  total: number;
}

/**
 * Creates or updates the six default medical departments. Safe to run many
 * times: existing departments are matched by slug.
 */
export async function seedDepartments(): Promise<DepartmentSeedResult> {
  let created = 0;
  let updated = 0;

  for (const department of DEFAULT_DEPARTMENTS) {
    const existing = await Department.findOne({ slug: department.slug });
    if (existing) {
      existing.name = department.name;
      existing.description = department.description;
      existing.icon = department.icon;
      existing.sortOrder = department.sortOrder;
      existing.isActive = true;
      await existing.save();
      updated += 1;
    } else {
      await Department.create({ ...department, isActive: true });
      created += 1;
    }
  }

  return { created, updated, total: DEFAULT_DEPARTMENTS.length };
}

export interface AdminSeedConfig {
  adminName: string;
  adminEmail: string;
  adminPassword?: string;
  complianceAdminEmail?: string;
  complianceAdminPassword?: string;
}

export interface AdminSeedResult {
  adminEmail: string;
  adminStatus: "created" | "updated";
  complianceAdminEmail: string;
  complianceAdminStatus: "created" | "updated";
}

/** Validates a seed password from env and returns it, or throws a clear error. */
export function requireValidPassword(label: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`${label} is required. Set it in your .env file before seeding.`);
  }
  const parsed = passwordSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]?.message ?? "password does not meet requirements";
    throw new Error(`${label} is invalid: ${issue}`);
  }
  return parsed.data;
}

async function upsertAdmin(
  name: string,
  email: string,
  password: string,
  isComplianceAdmin: boolean
): Promise<"created" | "updated"> {
  const existing = await User.findOne({ email });
  const passwordHash = await hashPassword(password);

  if (existing) {
    existing.name = name;
    existing.passwordHash = passwordHash;
    existing.role = "admin";
    existing.provider = "credentials";
    existing.isSuspended = false;
    existing.isComplianceAdmin = isComplianceAdmin;
    await existing.save();
    return "updated";
  }

  await User.create({
    name,
    email,
    passwordHash,
    role: "admin",
    provider: "credentials",
    isComplianceAdmin,
  });
  return "created";
}

/**
 * Creates or updates the two admin accounts required by the platform:
 * - the main administrator (ADMIN_EMAIL / ADMIN_PASSWORD)
 * - the compliance administrator (SEED_COMPLIANCE_ADMIN_EMAIL / SEED_COMPLIANCE_ADMIN_PASSWORD)
 *
 * Both are role "admin". Two separate accounts are required because
 * exceptional clinical access needs a second admin to approve it.
 * Passwords are never hardcoded; they must come from environment variables.
 */
export async function seedAdmins(config: AdminSeedConfig): Promise<AdminSeedResult> {
  const adminEmail = config.adminEmail.trim().toLowerCase();
  const complianceAdminEmail = (config.complianceAdminEmail ?? "").trim().toLowerCase();

  if (!adminEmail) {
    throw new Error("ADMIN_EMAIL is required before seeding.");
  }
  if (!complianceAdminEmail) {
    throw new Error(
      "SEED_COMPLIANCE_ADMIN_EMAIL is required. Set it in your .env file before seeding."
    );
  }
  if (complianceAdminEmail === adminEmail) {
    throw new Error(
      "SEED_COMPLIANCE_ADMIN_EMAIL must be different from ADMIN_EMAIL. The two-admin workflow needs two separate admin accounts."
    );
  }

  const adminPassword = requireValidPassword("ADMIN_PASSWORD", config.adminPassword);
  const complianceAdminPassword = requireValidPassword(
    "SEED_COMPLIANCE_ADMIN_PASSWORD",
    config.complianceAdminPassword
  );

  const adminStatus = await upsertAdmin(
    config.adminName.trim() || "CareSync Admin",
    adminEmail,
    adminPassword,
    false
  );
  const complianceAdminStatus = await upsertAdmin(
    "CareSync Compliance Admin",
    complianceAdminEmail,
    complianceAdminPassword,
    true
  );

  return { adminEmail, adminStatus, complianceAdminEmail, complianceAdminStatus };
}
