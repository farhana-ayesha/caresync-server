export const ROLES = ["user", "operator", "admin"] as const;

export type Role = (typeof ROLES)[number];

/** User shape that is safe to send to the browser (never includes passwordHash). */
export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  provider: "credentials" | "google";
  profileImage: string | null;
  phone: string | null;
  bio: string | null;
  isComplianceAdmin: boolean;
  createdAt: string;
}

/** Data extracted from a verified JWT and attached to authenticated requests. */
export interface AuthContext {
  userId: string;
  role: Role;
  csrf: string;
}
