import mongoose from "mongoose";
import { AppError } from "./api-response.js";
import { Doctor, type DoctorDocument } from "../models/doctor.model.js";

/** Loads the doctor profile owned by an operator account, or throws 404. */
export async function getDoctorForUser(userId: string): Promise<DoctorDocument> {
  if (!mongoose.isValidObjectId(userId)) {
    throw new AppError(
      404,
      "Doctor profile not found",
      "DOCTOR_PROFILE_NOT_FOUND"
    );
  }
  const doctor = await Doctor.findOne({ user: userId });
  if (!doctor) {
    throw new AppError(
      404,
      "Complete your doctor profile before using this feature.",
      "DOCTOR_PROFILE_NOT_FOUND"
    );
  }
  return doctor;
}

/**
 * Loads the operator's doctor profile and ensures an admin has approved it.
 * Used by features that publish slots or handle patients.
 */
export async function requireApprovedDoctor(
  userId: string
): Promise<DoctorDocument> {
  const doctor = await getDoctorForUser(userId);
  if (doctor.verificationStatus !== "approved") {
    throw new AppError(
      403,
      "Your doctor profile is awaiting verification. You can use this feature once an admin approves it.",
      "DOCTOR_NOT_APPROVED"
    );
  }
  return doctor;
}
