import crypto from "node:crypto";
import { env } from "../config/env.js";
import { AppError } from "../lib/api-response.js";
import { SlotLock } from "../models/slot-lock.model.js";

const MAX_ATTEMPTS = 5;

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Acquires a short-lived lock for one doctor's schedule on one date.
 *
 * The unique (doctor, date) index on SlotLock makes this atomic: if another
 * request holds a live lock we wait a little (with jitter) and retry. Locks
 * whose holder crashed are deleted once expired and the acquisition retried.
 * Returns the lock token, or throws 409 SLOT_SCHEDULE_BUSY.
 */
export async function acquireSlotLock(
  doctorId: string,
  date: string
): Promise<string> {
  const token = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + env.SLOT_LOCK_TTL_MS);

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      await SlotLock.create({ doctor: doctorId, date, token, expiresAt });
      return token;
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;

      // Someone else holds the lock. Clear it if it has already expired.
      const existing = await SlotLock.findOne({ doctor: doctorId, date });
      if (existing && existing.expiresAt.getTime() <= Date.now()) {
        await SlotLock.deleteOne({ _id: existing._id, token: existing.token });
        continue;
      }

      if (attempt < MAX_ATTEMPTS) {
        const jitter = Math.floor(Math.random() * 60);
        await sleep(80 * attempt + jitter);
      }
    }
  }

  throw new AppError(
    409,
    "Another schedule update is in progress for this date. Please try again.",
    "SLOT_SCHEDULE_BUSY"
  );
}

/** Releases a lock previously acquired with acquireSlotLock. */
export async function releaseSlotLock(
  doctorId: string,
  date: string,
  token: string
): Promise<void> {
  await SlotLock.deleteOne({ doctor: doctorId, date, token });
}

/** Runs `task` while holding the schedule lock for the doctor and date. */
export async function withSlotLock<T>(
  doctorId: string,
  date: string,
  task: () => Promise<T>
): Promise<T> {
  const token = await acquireSlotLock(doctorId, date);
  try {
    return await task();
  } finally {
    await releaseSlotLock(doctorId, date, token);
  }
}
