import { AppError } from "../lib/api-response.js";
import {
  OPERATOR_PROFILE_POPULATE,
  toOperatorDoctorProfile,
  type DoctorProfileLike,
} from "../lib/operator-profile.js";
import { Department } from "../models/department.model.js";
import { Doctor } from "../models/doctor.model.js";
import type { PublicUser } from "../types/auth.js";
import type {
  OperatorDoctorProfile,
  OperatorDoctorProfileInput,
} from "../types/operator.js";

/** Returns the operator's doctor profile, or null before they create one. */
export async function getOperatorDoctorProfile(
  userId: string
): Promise<OperatorDoctorProfile | null> {
  const doctor = await Doctor.findOne({ user: userId }).populate(
    OPERATOR_PROFILE_POPULATE
  );
  return doctor
    ? toOperatorDoctorProfile(doctor as unknown as DoctorProfileLike)
    : null;
}

/**
 * Creates or updates the doctor profile owned by an operator account.
 *
 * - A new profile is submitted for admin verification (status "pending").
 * - Rejected or incomplete profiles go back to "pending" when resubmitted.
 * - Profiles that are already approved stay approved so small updates (fee,
 *   clinic address) do not take the doctor off the public catalog.
 */
export async function saveOperatorDoctorProfile(
  user: PublicUser,
  input: OperatorDoctorProfileInput
): Promise<{ profile: OperatorDoctorProfile; created: boolean }> {
  const department = await Department.findOne({
    _id: input.departmentId,
    isActive: true,
  }).select("_id");
  if (!department) {
    throw new AppError(400, "Validation failed", "VALIDATION_ERROR", [
      { field: "departmentId", message: "Choose a valid medical department" },
    ]);
  }

  const fields = {
    doctorName: user.name,
    department: department._id,
    specialization: input.specialization,
    qualifications: input.qualifications,
    experienceYears: input.experienceYears,
    licenseNumber: input.licenseNumber,
    licenseDocumentUrl: input.licenseDocumentUrl || undefined,
    clinicName: input.clinicName,
    clinicAddress: input.clinicAddress,
    city: input.city,
    area: input.area || undefined,
    consultationFee: input.consultationFee,
  };

  let doctor = await Doctor.findOne({ user: user.id });
  const created = !doctor;
  if (!doctor) {
    doctor = await Doctor.create({
      ...fields,
      user: user.id,
      verificationStatus: "pending",
      verifiedBadge: false,
      ownerSuspended: false,
    });
  } else {
    doctor.set(fields);
    if (
      doctor.verificationStatus === "incomplete" ||
      doctor.verificationStatus === "rejected"
    ) {
      doctor.verificationStatus = "pending";
      doctor.verificationNote = undefined;
    }
    await doctor.save();
  }

  const populated = await Doctor.findById(doctor._id).populate(
    OPERATOR_PROFILE_POPULATE
  );
  return {
    profile: toOperatorDoctorProfile(populated as unknown as DoctorProfileLike),
    created,
  };
}
