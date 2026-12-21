import { z } from "zod";

/** Treats empty query strings ("?from=") the same as an omitted parameter. */
export function emptyToUndefined(value: unknown): unknown {
  return value === "" || value === undefined || value === null ? undefined : value;
}

/** Query parameters shared by paginated list endpoints. */
export const paginationQuerySchema = z.object({
  page: z.preprocess(
    emptyToUndefined,
    z.coerce
      .number({ error: "Page must be a number" })
      .int("Page must be a whole number")
      .min(1, "Page must be 1 or greater")
      .default(1)
  ),
  limit: z.preprocess(
    emptyToUndefined,
    z.coerce
      .number({ error: "Limit must be a number" })
      .int("Limit must be a whole number")
      .min(1, "Limit must be at least 1")
      .max(100, "Limit must be at most 100")
      .default(20)
  ),
});
