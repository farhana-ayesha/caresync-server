import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import {
  AppError,
  buildPaginationMeta,
  sendSuccess,
} from "../lib/api-response.js";
import { toOperatorSlot } from "../lib/appointments.js";
import { requireApprovedDoctor } from "../lib/doctor-access.js";
import { emptyToUndefined, paginationQuerySchema } from "../lib/query.js";
import {
  dateStringSchema,
  isEndAfterStart,
  timeStringSchema,
} from "../lib/slot-time.js";
import { daysBetween, getDhakaDate } from "../lib/time.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { SLOT_MODES, SLOT_STATUSES, Slot } from "../models/slot.model.js";
import { expireStaleAppointments } from "../services/appointment.service.js";
import {
  createSlot,
  deleteSlot,
  updateSlot,
} from "../services/slot.service.js";

export const slotsRouter = Router();

// Every slot management endpoint belongs to the logged-in operator.
slotsRouter.use(requireAuth, requireRole("operator"));

const slotFieldsSchema = z.object({
  date: dateStringSchema,
  startTime: timeStringSchema,
  endTime: timeStringSchema,
  consultationFee: z
    .number({ error: "Consultation fee must be a number" })
    .min(0, "Consultation fee cannot be negative")
    .max(1_000_000, "Consultation fee is too large"),
  mode: z.enum(SLOT_MODES, { error: "Mode must be either in-person or online" }),
});

const createSlotSchema = slotFieldsSchema.refine(
  (data) => isEndAfterStart(data.startTime, data.endTime),
  { path: ["endTime"], message: "End time must be after start time" }
);

const updateSlotSchema = slotFieldsSchema
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Provide at least one field to update",
  });

const listSlotsQuerySchema = paginationQuerySchema
  .extend({
    from: z.preprocess(emptyToUndefined, dateStringSchema.optional()),
    to: z.preprocess(emptyToUndefined, dateStringSchema.optional()),
    status: z.preprocess(
      emptyToUndefined,
      z.enum(SLOT_STATUSES, { error: "Unknown slot status" }).optional()
    ),
  })
  .refine((data) => !data.from || !data.to || data.to >= data.from, {
    path: ["to"],
    message: "End date must be on or after start date",
  })
  .refine(
    (data) =>
      !data.from || !data.to || daysBetween(data.from, data.to) <= 60,
    { path: ["to"], message: "Date range cannot be longer than 60 days" }
  );

function parseSlotId(value: unknown): string {
  if (typeof value !== "string" || !mongoose.isValidObjectId(value)) {
    throw new AppError(404, "Slot not found", "SLOT_NOT_FOUND");
  }
  return value;
}

// GET /api/slots — the operator's own consultation slots (upcoming by default).
slotsRouter.get("/", async (req, res) => {
  const query = listSlotsQuerySchema.parse(req.query);
  const doctor = await requireApprovedDoctor(req.auth!.userId);
  await expireStaleAppointments();

  const from = query.from ?? getDhakaDate();
  const to = query.to ?? undefined;

  const filter: Record<string, unknown> = {
    doctor: doctor._id,
    date: to ? { $gte: from, $lte: to } : { $gte: from },
  };
  if (query.status) filter.status = query.status;

  const skip = (query.page - 1) * query.limit;
  const [slots, total] = await Promise.all([
    Slot.find(filter)
      .sort({ date: 1, startTime: 1 })
      .skip(skip)
      .limit(query.limit),
    Slot.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: "Slots fetched",
    data: slots.map(toOperatorSlot),
    meta: buildPaginationMeta(query.page, query.limit, total),
  });
});

// POST /api/slots — create a slot. Doctor, clinic and doctor name are taken
// from the session, never from the request body.
slotsRouter.post("/", async (req, res) => {
  const doctor = await requireApprovedDoctor(req.auth!.userId);
  const input = createSlotSchema.parse(req.body);
  const slot = await createSlot(doctor, input);

  return sendSuccess(res, {
    status: 201,
    message: "Slot created",
    data: toOperatorSlot(slot),
  });
});

// PATCH /api/slots/:id — edit one of the operator's available slots.
slotsRouter.patch("/:id", async (req, res) => {
  const slotId = parseSlotId(req.params.id);
  const doctor = await requireApprovedDoctor(req.auth!.userId);
  const patch = updateSlotSchema.parse(req.body);
  const slot = await updateSlot(doctor, slotId, patch);

  return sendSuccess(res, {
    message: "Slot updated",
    data: toOperatorSlot(slot),
  });
});

// DELETE /api/slots/:id — remove one of the operator's free slots.
slotsRouter.delete("/:id", async (req, res) => {
  const slotId = parseSlotId(req.params.id);
  const doctor = await requireApprovedDoctor(req.auth!.userId);
  await deleteSlot(doctor, slotId);

  return sendSuccess(res, {
    message: "Slot deleted",
    data: { id: slotId },
  });
});
