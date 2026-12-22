import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import {
  AppError,
  buildPaginationMeta,
  sendSuccess,
} from "../lib/api-response.js";
import { DOCTOR_PUBLIC_POPULATE, toPublicDoctor } from "../lib/catalog.js";
import { toPublicSlot } from "../lib/appointments.js";
import { escapeRegex } from "../lib/regex.js";
import { dateStringSchema } from "../lib/slot-time.js";
import {
  addDaysToDate,
  daysBetween,
  getDhakaDate,
  getDhakaTime,
} from "../lib/time.js";
import { Department } from "../models/department.model.js";
import { Doctor } from "../models/doctor.model.js";
import { Slot } from "../models/slot.model.js";
import { expireStaleAppointments } from "../services/appointment.service.js";

export const doctorsRouter = Router();

/** Treats empty query strings ("?minFee=") the same as an omitted parameter. */
const emptyToUndefined = (value: unknown) =>
  value === "" || value === undefined || value === null ? undefined : value;

const optionalFee = z.preprocess(
  emptyToUndefined,
  z.coerce
    .number({ error: "Fee must be a number" })
    .min(0, "Fee cannot be negative")
    .max(1_000_000, "Fee is too large")
    .optional()
);

const doctorQuerySchema = z
  .object({
    q: z.string().trim().max(100, "Search text is too long").optional(),
    department: z.string().trim().max(120).optional(),
    location: z.string().trim().max(100, "Location is too long").optional(),
    city: z.string().trim().max(100).optional(),
    minFee: optionalFee,
    maxFee: optionalFee,
    sort: z
      .enum(["rating", "fee_asc", "fee_desc", "experience", "newest"])
      .default("rating"),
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
        .max(50, "Limit must be at most 50")
        .default(9)
    ),
  })
  .refine(
    (query) =>
      query.minFee === undefined ||
      query.maxFee === undefined ||
      query.minFee <= query.maxFee,
    {
      path: ["maxFee"],
      message: "Maximum fee must be greater than or equal to minimum fee",
    }
  );

const SORT_OPTIONS: Record<
  z.infer<typeof doctorQuerySchema>["sort"],
  Record<string, 1 | -1>
> = {
  rating: { ratingAverage: -1, ratingCount: -1, _id: 1 },
  fee_asc: { consultationFee: 1, _id: 1 },
  fee_desc: { consultationFee: -1, _id: 1 },
  experience: { experienceYears: -1, _id: 1 },
  newest: { createdAt: -1, _id: 1 },
};

// GET /api/doctors — public catalog of approved doctors.
// Supports compound filtering (search text, department, location, city, fee
// range), sorting and server-side pagination with .skip() and .limit().
doctorsRouter.get("/", async (req, res) => {
  const query = doctorQuerySchema.parse(req.query);

  const filter: Record<string, unknown> = {
    verificationStatus: "approved",
    ownerSuspended: { $ne: true },
  };
  const andConditions: Record<string, unknown>[] = [];

  // Every search word must match the doctor's name, specialization, clinic or location.
  if (query.q) {
    const tokens = query.q.split(/\s+/).filter(Boolean).slice(0, 5);
    for (const token of tokens) {
      const pattern = new RegExp(escapeRegex(token), "i");
      andConditions.push({
        $or: [
          { doctorName: pattern },
          { specialization: pattern },
          { clinicName: pattern },
          { city: pattern },
          { area: pattern },
        ],
      });
    }
  }

  if (query.department) {
    const departmentValue = query.department.trim();
    const department = mongoose.isValidObjectId(departmentValue)
      ? await Department.findOne({
          $or: [{ _id: departmentValue }, { slug: departmentValue.toLowerCase() }],
        })
      : await Department.findOne({ slug: departmentValue.toLowerCase() });

    if (!department) {
      return sendSuccess(res, {
        message: "Doctors fetched",
        data: [],
        meta: buildPaginationMeta(query.page, query.limit, 0),
      });
    }
    filter.department = department._id;
  }

  if (query.minFee !== undefined || query.maxFee !== undefined) {
    const feeRange: Record<string, number> = {};
    if (query.minFee !== undefined) feeRange.$gte = query.minFee;
    if (query.maxFee !== undefined) feeRange.$lte = query.maxFee;
    filter.consultationFee = feeRange;
  }

  if (query.city) {
    filter.city = new RegExp(`^${escapeRegex(query.city.trim())}$`, "i");
  }

  if (query.location) {
    const pattern = new RegExp(escapeRegex(query.location.trim()), "i");
    andConditions.push({
      $or: [{ city: pattern }, { area: pattern }, { clinicAddress: pattern }],
    });
  }

  if (andConditions.length > 0) {
    filter.$and = andConditions;
  }

  const skip = (query.page - 1) * query.limit;

  const [doctors, total] = await Promise.all([
    Doctor.find(filter)
      .sort(SORT_OPTIONS[query.sort])
      .skip(skip)
      .limit(query.limit)
      .populate(DOCTOR_PUBLIC_POPULATE),
    Doctor.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: "Doctors fetched",
    data: doctors.map(toPublicDoctor),
    meta: buildPaginationMeta(query.page, query.limit, total),
  });
});

const doctorSlotsQuerySchema = z
  .object({
    from: z.preprocess(emptyToUndefined, dateStringSchema.optional()),
    to: z.preprocess(emptyToUndefined, dateStringSchema.optional()),
  })
  .refine((data) => !data.from || !data.to || data.to >= data.from, {
    path: ["to"],
    message: "End date must be on or after start date",
  })
  .refine(
    (data) => !data.from || !data.to || daysBetween(data.from, data.to) <= 60,
    { path: ["to"], message: "Date range cannot be longer than 60 days" }
  );

// GET /api/doctors/:id/slots — available, upcoming consultation slots for one
// approved doctor. Used by the doctor profile page to pick a slot.
doctorsRouter.get("/:id/slots", async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(404, "Doctor not found", "DOCTOR_NOT_FOUND");
  }

  const query = doctorSlotsQuerySchema.parse(req.query);
  const doctor = await Doctor.findOne({
    _id: id,
    verificationStatus: "approved",
    ownerSuspended: { $ne: true },
  }).select("_id");
  if (!doctor) {
    throw new AppError(404, "Doctor not found", "DOCTOR_NOT_FOUND");
  }

  // Release holds whose payment window has passed before listing slots.
  await expireStaleAppointments();

  const today = getDhakaDate();
  const nowTime = getDhakaTime();
  const from = query.from && query.from > today ? query.from : today;

  if (query.to) {
    if (query.to < from) {
      return sendSuccess(res, { message: "Slots fetched", data: [] });
    }
    if (daysBetween(from, query.to) > 60) {
      throw new AppError(400, "Validation failed", "VALIDATION_ERROR", [
        { field: "to", message: "Date range cannot be longer than 60 days" },
      ]);
    }
  }

  const to = query.to ?? addDaysToDate(from, 14);
  const slots = await Slot.find({
    doctor: doctor._id,
    status: "available",
    date: { $gte: from, $lte: to },
    // Slots earlier today are no longer bookable.
    $or: [{ date: { $gt: today } }, { date: today, startTime: { $gt: nowTime } }],
  }).sort({ date: 1, startTime: 1 });

  return sendSuccess(res, {
    message: "Slots fetched",
    data: slots.map(toPublicSlot),
  });
});

// GET /api/doctors/:id — public profile of one approved doctor.
doctorsRouter.get("/:id", async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(404, "Doctor not found", "DOCTOR_NOT_FOUND");
  }

  const doctor = await Doctor.findOne({
    _id: id,
    verificationStatus: "approved",
    ownerSuspended: { $ne: true },
  }).populate(DOCTOR_PUBLIC_POPULATE);

  if (!doctor) {
    throw new AppError(404, "Doctor not found", "DOCTOR_NOT_FOUND");
  }

  return sendSuccess(res, {
    message: "Doctor fetched",
    data: toPublicDoctor(doctor),
  });
});
