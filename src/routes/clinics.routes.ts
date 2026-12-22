import { Router } from "express";
import { sendSuccess } from "../lib/api-response.js";
import { DOCTOR_PUBLIC_POPULATE } from "../lib/catalog.js";
import { Doctor } from "../models/doctor.model.js";
import type {
  PublicClinic,
  PublicClinicDepartment,
} from "../types/catalog.js";

export const clinicsRouter = Router();

interface PopulatedDepartmentRef {
  _id: { toString(): string };
  name?: string;
  slug?: string;
}

interface PopulatedUserRef {
  profileImage?: string;
}

// GET /api/clinics — approved clinics grouped by location, with the doctors
// and departments available at each clinic, plus the list of covered cities.
clinicsRouter.get("/", async (_req, res) => {
  const doctors = await Doctor.find({
    verificationStatus: "approved",
    ownerSuspended: { $ne: true },
  })
    .sort({ clinicName: 1, doctorName: 1 })
    .populate(DOCTOR_PUBLIC_POPULATE);

  const clinicMap = new Map<
    string,
    PublicClinic & { departmentIds: Set<string> }
  >();
  const cities = new Set<string>();

  for (const doctor of doctors) {
    const department = doctor.department as unknown as
      | PopulatedDepartmentRef
      | null
      | undefined;
    const user = doctor.user as unknown as PopulatedUserRef | null | undefined;
    const departmentInfo: PublicClinicDepartment = {
      id: department?._id?.toString() ?? "",
      name: department?.name ?? "",
      slug: department?.slug ?? "",
    };
    const area = doctor.area ?? null;
    const key = [doctor.clinicName, doctor.clinicAddress, doctor.city, area ?? ""].join("|");

    let clinic = clinicMap.get(key);
    if (!clinic) {
      clinic = {
        name: doctor.clinicName,
        address: doctor.clinicAddress,
        city: doctor.city,
        area,
        departments: [],
        departmentIds: new Set<string>(),
        doctors: [],
      };
      clinicMap.set(key, clinic);
    }

    if (departmentInfo.id && !clinic.departmentIds.has(departmentInfo.id)) {
      clinic.departmentIds.add(departmentInfo.id);
      clinic.departments.push(departmentInfo);
    }

    clinic.doctors.push({
      id: doctor._id.toString(),
      name: doctor.doctorName,
      specialization: doctor.specialization,
      experienceYears: doctor.experienceYears,
      consultationFee: doctor.consultationFee,
      profileImage: user?.profileImage ?? null,
    });

    cities.add(doctor.city);
  }

  const clinics: PublicClinic[] = Array.from(clinicMap.values())
    .map(({ departmentIds: _departmentIds, ...clinic }) => clinic)
    .sort((a, b) => {
      const cityCompare = a.city.localeCompare(b.city);
      return cityCompare !== 0 ? cityCompare : a.name.localeCompare(b.name);
    });

  return sendSuccess(res, {
    message: "Clinics fetched",
    data: {
      clinics,
      cities: Array.from(cities).sort((a, b) => a.localeCompare(b)),
    },
  });
});
