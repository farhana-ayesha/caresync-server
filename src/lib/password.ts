import bcrypt from "bcryptjs";
import { z } from "zod";

/**
 * Assignment password rule: at least 6 characters, including at least
 * one uppercase letter and one lowercase letter.
 */
export const passwordSchema = z
  .string()
  .min(6, "Password must be at least 6 characters long")
  .max(72, "Password must be at most 72 characters long")
  .regex(/[A-Z]/, "Password must include at least one uppercase letter")
  .regex(/[a-z]/, "Password must include at least one lowercase letter");

const SALT_ROUNDS = 10;

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS);
}

export async function verifyPassword(
  password: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}
