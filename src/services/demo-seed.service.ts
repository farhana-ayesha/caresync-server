import type { Types } from "mongoose";
import { hashPassword } from "../lib/password.js";
import { addDaysToDate, getDhakaDate } from "../lib/time.js";
import { Department } from "../models/department.model.js";
import { Doctor, type DoctorDocument } from "../models/doctor.model.js";
import { Slot, type SlotMode } from "../models/slot.model.js";
import { User } from "../models/user.model.js";
import { requireValidPassword } from "./seed.service.js";

const DEMO_PATIENT_NAME = "Nusrat Jahan";
const DEMO_OPERATOR_NAME = "Dr. Farhana Rahman";

/** Upcoming days (from today in Bangladesh time) that get demo slots. */
const SLOT_DAY_OFFSETS = [2, 4];

const SLOT_TEMPLATES: Array<{
  startTime: string;
  endTime: string;
  mode: SlotMode;
}> = [
  { startTime: "10:00", endTime: "10:30", mode: "in-person" },
  { startTime: "18:00", endTime: "18:30", mode: "online" },
];

interface DemoDoctorSeed {
  /** Operator login email; empty for the demo operator (SEED_OPERATOR_EMAIL). */
  email: string;
  name: string;
  departmentSlug: string;
  specialization: string;
  qualifications: string;
  experienceYears: number;
  licenseNumber: string;
  clinicName: string;
  clinicAddress: string;
  city: string;
  area: string;
  consultationFee: number;
  ratingAverage: number;
  ratingCount: number;
  verifiedBadge: boolean;
}

/**
 * Demo specialists across all six departments. The first entry is the account
 * behind SEED_OPERATOR_EMAIL. The others are extra approved doctors so the
 * public catalog, home page and AI suggestions have realistic content.
 */
const DEMO_DOCTORS: DemoDoctorSeed[] = [
  {
    email: "",
    name: "Dr. Farhana Rahman",
    departmentSlug: "cardiology",
    specialization: "Interventional Cardiology",
    qualifications: "MBBS, FCPS (Cardiology), FESC",
    experienceYears: 14,
    licenseNumber: "BMDC Reg. No. 41257",
    clinicName: "Dhaka Heart & Vascular Centre",
    clinicAddress: "House 24, Road 7, Dhanmondi",
    city: "Dhaka",
    area: "Dhanmondi",
    consultationFee: 1000,
    ratingAverage: 4.9,
    ratingCount: 126,
    verifiedBadge: true,
  },
  {
    email: "imtiaz.hossain@caresync.com",
    name: "Dr. Imtiaz Hossain",
    departmentSlug: "cardiology",
    specialization: "Clinical Cardiology & Hypertension",
    qualifications: "MBBS, MD (Cardiology)",
    experienceYears: 11,
    licenseNumber: "BMDC Reg. No. 52318",
    clinicName: "Chattogram Metro Heart Clinic",
    clinicAddress: "104 CDA Avenue, Nasirabad",
    city: "Chattogram",
    area: "Nasirabad",
    consultationFee: 900,
    ratingAverage: 4.7,
    ratingCount: 94,
    verifiedBadge: true,
  },
  {
    email: "sabrina.karim@caresync.com",
    name: "Dr. Sabrina Karim",
    departmentSlug: "neurology",
    specialization: "Neurology & Headache Disorders",
    qualifications: "MBBS, MD (Neurology)",
    experienceYears: 12,
    licenseNumber: "BMDC Reg. No. 38914",
    clinicName: "Neuro Care & Diagnostic Centre",
    clinicAddress: "Plot 12, Road 2, Shyamoli",
    city: "Dhaka",
    area: "Shyamoli",
    consultationFee: 1200,
    ratingAverage: 4.8,
    ratingCount: 87,
    verifiedBadge: true,
  },
  {
    email: "tanvir.ahmed@caresync.com",
    name: "Dr. Tanvir Ahmed",
    departmentSlug: "pediatrics",
    specialization: "General Pediatrics & Child Nutrition",
    qualifications: "MBBS, FCPS (Pediatrics), DCH",
    experienceYears: 9,
    licenseNumber: "BMDC Reg. No. 60142",
    clinicName: "Little Steps Child Care Centre",
    clinicAddress: "House 8, Road 11, Banani",
    city: "Dhaka",
    area: "Banani",
    consultationFee: 700,
    ratingAverage: 4.7,
    ratingCount: 112,
    verifiedBadge: true,
  },
  {
    email: "shamima.akter@caresync.com",
    name: "Dr. Shamima Akter",
    departmentSlug: "pediatrics",
    specialization: "Pediatric Medicine & Newborn Care",
    qualifications: "MBBS, FCPS (Pediatrics)",
    experienceYears: 15,
    licenseNumber: "BMDC Reg. No. 31476",
    clinicName: "Sylhet Child & Mother Care Centre",
    clinicAddress: "Airport Road, Zindabazar",
    city: "Sylhet",
    area: "Zindabazar",
    consultationFee: 650,
    ratingAverage: 4.9,
    ratingCount: 143,
    verifiedBadge: true,
  },
  {
    email: "ayesha.siddiqua@caresync.com",
    name: "Dr. Ayesha Siddiqua",
    departmentSlug: "dermatology",
    specialization: "Dermatology, Acne & Skin Allergy",
    qualifications: "MBBS, DDV (Dermatology)",
    experienceYears: 8,
    licenseNumber: "BMDC Reg. No. 66109",
    clinicName: "Skin Health & Laser Clinic",
    clinicAddress: "House 41, Road 12, Uttara Sector 10",
    city: "Dhaka",
    area: "Uttara",
    consultationFee: 800,
    ratingAverage: 4.6,
    ratingCount: 76,
    verifiedBadge: true,
  },
  {
    email: "mahmudul.hasan@caresync.com",
    name: "Dr. Mahmudul Hasan",
    departmentSlug: "orthopedics",
    specialization: "Orthopedic Surgery & Spine Care",
    qualifications: "MBBS, MS (Orthopedics)",
    experienceYears: 13,
    licenseNumber: "BMDC Reg. No. 44803",
    clinicName: "City Orthopaedic & Spine Centre",
    clinicAddress: "House 19, Road 5, Sector 3, Uttara",
    city: "Dhaka",
    area: "Uttara",
    consultationFee: 1000,
    ratingAverage: 4.7,
    ratingCount: 69,
    verifiedBadge: true,
  },
  {
    email: "farzana.yasmin@caresync.com",
    name: "Dr. Farzana Yasmin",
    departmentSlug: "general-medicine",
    specialization: "Internal Medicine & Diabetes Care",
    qualifications: "MBBS, FCPS (Medicine)",
    experienceYears: 10,
    licenseNumber: "BMDC Reg. No. 55120",
    clinicName: "Green Life Diagnostic & Consultation Centre",
    clinicAddress: "House 17, Road 3, Mirpur DOHS",
    city: "Dhaka",
    area: "Mirpur",
    consultationFee: 600,
    ratingAverage: 4.8,
    ratingCount: 158,
    verifiedBadge: true,
  },
  {
    email: "tasnim.chowdhury@caresync.com",
    name: "Dr. Tasnim Chowdhury",
    departmentSlug: "general-medicine",
    specialization: "General Practice & Preventive Health",
    qualifications: "MBBS, PGT (Internal Medicine)",
    experienceYears: 4,
    licenseNumber: "BMDC Reg. No. 78430",
    clinicName: "Rajshahi Community Health Centre",
    clinicAddress: "House 6, Road 2, Shaheb Bazar",
    city: "Rajshahi",
    area: "Shaheb Bazar",
    consultationFee: 500,
    ratingAverage: 0,
    ratingCount: 0,
    verifiedBadge: false,
  },
];

export interface DemoSeedConfig {
  patientEmail: string;
  patientPassword?: string;
  operatorEmail: string;
  operatorPassword?: string;
}

export interface DemoSeedResult {
  patientEmail: string;
  patientStatus: "created" | "updated";
  operatorEmail: string;
  operatorStatus: "created" | "updated";
  doctorProfiles: { created: number; updated: number };
  slots: { created: number; existing: number };
}

async function upsertDemoUser(
  name: string,
  email: string,
  role: "user" | "operator",
  passwordHash: string,
  extras: { phone?: string } = {}
): Promise<{ userId: Types.ObjectId; status: "created" | "updated" }> {
  const existing = await User.findOne({ email });

  if (existing) {
    existing.name = name;
    existing.passwordHash = passwordHash;
    existing.role = role;
    existing.provider = "credentials";
    existing.isSuspended = false;
    existing.isComplianceAdmin = false;
    if (extras.phone) existing.phone = extras.phone;
    await existing.save();
    return { userId: existing._id, status: "updated" };
  }

  const created = await User.create({
    name,
    email,
    passwordHash,
    role,
    provider: "credentials",
    isComplianceAdmin: false,
    ...extras,
  });
  return { userId: created._id, status: "created" };
}

async function upsertDemoDoctor(
  userId: Types.ObjectId,
  departmentId: Types.ObjectId,
  seed: DemoDoctorSeed
): Promise<{ status: "created" | "updated"; doctor: DoctorDocument }> {
  const fields = {
    doctorName: seed.name,
    department: departmentId,
    specialization: seed.specialization,
    qualifications: seed.qualifications,
    experienceYears: seed.experienceYears,
    licenseNumber: seed.licenseNumber,
    clinicName: seed.clinicName,
    clinicAddress: seed.clinicAddress,
    city: seed.city,
    area: seed.area,
    consultationFee: seed.consultationFee,
    ratingAverage: seed.ratingAverage,
    ratingCount: seed.ratingCount,
    verificationStatus: "approved" as const,
    verifiedBadge: seed.verifiedBadge,
    ownerSuspended: false,
  };

  const existing = await Doctor.findOne({ user: userId });
  if (existing) {
    existing.set(fields);
    await existing.save();
    return { status: "updated", doctor: existing };
  }

  const created = await Doctor.create({ user: userId, ...fields });
  return { status: "created", doctor: created };
}

/**
 * Creates or updates the demo patient account, the demo operator account and
 * eight additional approved doctors, plus upcoming consultation slots for each
 * doctor. Safe to run many times: accounts are matched by email, doctor
 * profiles by owner user and slots by doctor/date/start time. Passwords are
 * validated first and never hardcoded.
 */
export async function seedDemoData(config: DemoSeedConfig): Promise<DemoSeedResult> {
  const patientEmail = config.patientEmail.trim().toLowerCase();
  const operatorEmail = config.operatorEmail.trim().toLowerCase();

  if (!patientEmail) {
    throw new Error("SEED_PATIENT_EMAIL is required before seeding demo accounts.");
  }
  if (!operatorEmail) {
    throw new Error("SEED_OPERATOR_EMAIL is required before seeding demo accounts.");
  }
  if (patientEmail === operatorEmail) {
    throw new Error(
      "SEED_PATIENT_EMAIL and SEED_OPERATOR_EMAIL must be different. The demo needs one patient and one operator account."
    );
  }

  const patientPassword = requireValidPassword(
    "SEED_PATIENT_PASSWORD",
    config.patientPassword
  );
  const operatorPassword = requireValidPassword(
    "SEED_OPERATOR_PASSWORD",
    config.operatorPassword
  );

  // Check every department before writing anything so a missing department
  // cannot leave half-created demo accounts behind.
  const departmentSlugs = Array.from(
    new Set(DEMO_DOCTORS.map((doctor) => doctor.departmentSlug))
  );
  const departments = await Department.find({
    slug: { $in: departmentSlugs },
  });
  const departmentIdBySlug = new Map(
    departments.map((department) => [department.slug, department._id])
  );
  const missingSlugs = departmentSlugs.filter(
    (slug) => !departmentIdBySlug.has(slug)
  );
  if (missingSlugs.length > 0) {
    throw new Error(
      `Departments missing (${missingSlugs.join(", ")}). Run seedDepartments() before seeding demo data.`
    );
  }

  const [patientHash, operatorHash] = await Promise.all([
    hashPassword(patientPassword),
    hashPassword(operatorPassword),
  ]);

  const patient = await upsertDemoUser(
    DEMO_PATIENT_NAME,
    patientEmail,
    "user",
    patientHash,
    { phone: "+8801711234567" }
  );

  const operator = await upsertDemoUser(
    DEMO_OPERATOR_NAME,
    operatorEmail,
    "operator",
    operatorHash
  );

  const doctorProfiles = { created: 0, updated: 0 };
  const doctors: DoctorDocument[] = [];

  for (const [index, seed] of DEMO_DOCTORS.entries()) {
    const isDemoOperator = index === 0;
    // Extra demo doctors share the operator password so every demo account
    // can also be used for local testing.
    const account = isDemoOperator
      ? operator
      : await upsertDemoUser(
          seed.name,
          seed.email.trim().toLowerCase(),
          "operator",
          operatorHash
        );

    const departmentId = departmentIdBySlug.get(seed.departmentSlug);
    if (!departmentId) {
      throw new Error(`Department "${seed.departmentSlug}" is missing.`);
    }

    const { status, doctor } = await upsertDemoDoctor(
      account.userId,
      departmentId,
      seed
    );
    doctorProfiles[status] += 1;
    doctors.push(doctor);
  }

  const today = getDhakaDate();
  const slots = { created: 0, existing: 0 };

  for (const doctor of doctors) {
    for (const offset of SLOT_DAY_OFFSETS) {
      const date = addDaysToDate(today, offset);

      for (const template of SLOT_TEMPLATES) {
        const result = await Slot.updateOne(
          { doctor: doctor._id, date, startTime: template.startTime },
          {
            $setOnInsert: {
              doctor: doctor._id,
              date,
              startTime: template.startTime,
              endTime: template.endTime,
              consultationFee: doctor.consultationFee,
              mode: template.mode,
              status: "available",
            },
          },
          { upsert: true }
        );

        if (result.upsertedCount > 0) {
          slots.created += 1;
        } else {
          slots.existing += 1;
        }
      }
    }
  }

  return {
    patientEmail,
    patientStatus: patient.status,
    operatorEmail,
    operatorStatus: operator.status,
    doctorProfiles,
    slots,
  };
}
