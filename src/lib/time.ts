const DHAKA_TIME_ZONE = "Asia/Dhaka";

function partsFor(date: Date, options: Intl.DateTimeFormatOptions) {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: DHAKA_TIME_ZONE,
    ...options,
  });
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") parts[part.type] = part.value;
  }
  return parts;
}

/** Today's date in Bangladesh, formatted as YYYY-MM-DD. */
export function getDhakaDate(date = new Date()): string {
  const parts = partsFor(date, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Current time in Bangladesh, formatted as HH:mm (24-hour). */
export function getDhakaTime(date = new Date()): string {
  const parts = partsFor(date, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return `${parts.hour}:${parts.minute}`;
}

/** Returns true when the given date and start time have already passed in Dhaka. */
export function isPastSlot(date: string, startTime: string, now = new Date()): boolean {
  const today = getDhakaDate(now);
  if (date < today) return true;
  if (date > today) return false;
  return startTime <= getDhakaTime(now);
}

/** Adds (or subtracts) whole days from a YYYY-MM-DD date string. */
export function addDaysToDate(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1));
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** Number of days between two YYYY-MM-DD dates (to - from). */
export function daysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000);
}
