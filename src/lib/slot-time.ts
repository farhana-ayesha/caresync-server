import { z } from "zod";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** True when the string is a real calendar date formatted as YYYY-MM-DD. */
export function isValidDateString(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export const dateStringSchema = z
  .string()
  .trim()
  .regex(DATE_PATTERN, "Date must be in YYYY-MM-DD format")
  .refine(isValidDateString, "Please enter a valid calendar date");

export const timeStringSchema = z
  .string()
  .trim()
  .regex(TIME_PATTERN, "Time must be in 24-hour HH:mm format");

export function isEndAfterStart(startTime: string, endTime: string): boolean {
  return endTime > startTime;
}
