import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { AppError, sendSuccess } from "../lib/api-response.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import {
  getOperatorDoctorProfile,
  saveOperatorDoctorProfile,
} from "../services/operator-profile.service.js";

export const operatorRouter = Router();

// The doctor profile belongs to the logged-in operator (Challenge 3).
operatorRouter.use(requireAuth, requireRole("operator"));

const profileSchema = z.object({
  departmentId: z
    .string({ error: "Choose a medical department" })
    .trim()
    .refine((value) => mongoose.isValidObjectId(value), {
      message: "Choose a valid medical department",
    }),
  specialization: z
    .string({ error: "Specialization is required" })
    .trim()
    .min(2, "Specialization must be at least 2 characters")
    .max(120, "Specialization must be at most 120 characters"),
  qualifications: z
    .string({ error: "Qualifications are required" })
    .trim()
    .min(2, "Qualifications must be at least 2 characters")
    .max(300, "Qualifications must be at most 300 characters"),
  experienceYears: z
    .number({ error: "Experience must be a number of years" })
    .int("Experience must be a whole number of years")
    .min(0, "Experience cannot be negative")
    .max(70, "Experience must be at most 70 years"),
  licenseNumber: z
    .string({ error: "BMDC registration number is required" })
    .trim()
    .min(2, "Registration number must be at least 2 characters")
    .max(60, "Registration number must be at most 60 characters"),
  licenseDocumentUrl: z
    .union([
      z.literal(""),
      z
        .string()
        .trim()
        .url("Enter a valid link to your license document")
        .max(500, "License document link is too long"),
    ])
    .optional(),
  clinicName: z
    .string({ error: "Clinic name is required" })
    .trim()
    .min(2, "Clinic name must be at least 2 characters")
    .max(140, "Clinic name must be at most 140 characters"),
  clinicAddress: z
    .string({ error: "Clinic address is required" })
    .trim()
    .min(3, "Clinic address must be at least 3 characters")
    .max(300, "Clinic address must be at most 300 characters"),
  city: z
    .string({ error: "City is required" })
    .trim()
    .min(2, "City must be at least 2 characters")
    .max(80, "City must be at most 80 characters"),
  area: z
    .string()
    .trim()
    .max(120, "Area must be at most 120 characters")
    .optional(),
  consultationFee: z
    .number({ error: "Consultation fee must be a number" })
    .min(0, "Consultation fee cannot be negative")
    .max(1_000_000, "Consultation fee is too large"),
});

// GET /api/operator/profile — the operator's own doctor profile and its
// verification status. Returns profile: null before the profile is created.
operatorRouter.get("/profile", async (req, res) => {
  const profile = await getOperatorDoctorProfile(req.auth!.userId);
  return sendSuccess(res, {
    message: "Doctor profile fetched",
    data: { profile },
  });
});

// PUT /api/operator/profile — create or update the doctor profile. The name
// is always taken from the session, never from the request body.
operatorRouter.put("/profile", async (req, res) => {
  const user = req.user;
  if (!user) {
    throw new AppError(401, "You must be logged in to continue", "UNAUTHORIZED");
  }
  const input = profileSchema.parse(req.body);
  const { profile, created } = await saveOperatorDoctorProfile(user, input);

  return sendSuccess(res, {
    status: created ? 201 : 200,
    message:
      profile.verificationStatus === "pending"
        ? "Doctor profile saved and submitted for verification"
        : "Doctor profile updated",
    data: { profile },
  });
});
