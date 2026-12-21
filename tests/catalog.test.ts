import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { Department } from "../src/models/department.model.js";
import { Doctor } from "../src/models/doctor.model.js";
import { User } from "../src/models/user.model.js";
import { seedDepartments } from "../src/services/seed.service.js";
import { setupTestDatabase } from "./helpers/test-db.js";

setupTestDatabase();

const app = createApp();

interface DoctorInput {
  name: string;
  email: string;
  departmentSlug: string;
  specialization: string;
  qualifications?: string;
  experienceYears: number;
  licenseNumber: string;
  clinicName: string;
  clinicAddress: string;
  city: string;
  area?: string;
  consultationFee: number;
  ratingAverage: number;
  ratingCount: number;
  verificationStatus?: "incomplete" | "pending" | "approved" | "rejected";
  profileImage?: string;
}

async function createDoctor(input: DoctorInput) {
  const department = await Department.findOne({ slug: input.departmentSlug });
  if (!department) throw new Error(`Missing department ${input.departmentSlug}`);

  const user = await User.create({
    name: input.name,
    email: input.email,
    role: "operator",
    provider: "credentials",
    profileImage: input.profileImage,
  });

  const doctor = await Doctor.create({
    user: user._id,
    doctorName: user.name,
    department: department._id,
    specialization: input.specialization,
    qualifications: input.qualifications ?? "MBBS, FCPS",
    experienceYears: input.experienceYears,
    licenseNumber: input.licenseNumber,
    licenseDocumentUrl: "https://example.com/private-license-scan.pdf",
    clinicName: input.clinicName,
    clinicAddress: input.clinicAddress,
    city: input.city,
    area: input.area,
    consultationFee: input.consultationFee,
    ratingAverage: input.ratingAverage,
    ratingCount: input.ratingCount,
    verificationStatus: input.verificationStatus ?? "approved",
    verificationNote: "Internal review note",
    verifiedBadge: (input.verificationStatus ?? "approved") === "approved",
  });

  return { user, doctor };
}

const seededDoctors: Awaited<ReturnType<typeof createDoctor>>[] = [];

beforeEach(async () => {
  // The test helper wipes all collections after every test, so seed fresh data.
  seededDoctors.length = 0;
  await seedDepartments();

  seededDoctors.push(
    await createDoctor({
      name: "Dr. Ayesha Rahman",
      email: "ayesha@example.com",
      departmentSlug: "cardiology",
      specialization: "Interventional Cardiology",
      qualifications: "MBBS, MD (Cardiology)",
      experienceYears: 14,
      licenseNumber: "BMDC-10001",
      clinicName: "Labaid Cardiac Center",
      clinicAddress: "House 12, Road 5, Dhanmondi",
      city: "Dhaka",
      area: "Dhanmondi",
      consultationFee: 900,
      ratingAverage: 4.9,
      ratingCount: 42,
      profileImage: "https://i.ibb.co/demo/ayesha.png",
    }),
    await createDoctor({
      name: "Dr. Kamrul Hasan",
      email: "kamrul@example.com",
      departmentSlug: "cardiology",
      specialization: "Cardiac Electrophysiology",
      experienceYears: 18,
      licenseNumber: "BMDC-10002",
      clinicName: "United Heart Institute",
      clinicAddress: "Plot 2, Gulshan Avenue",
      city: "Dhaka",
      area: "Gulshan",
      consultationFee: 1500,
      ratingAverage: 4.6,
      ratingCount: 20,
    }),
    await createDoctor({
      name: "Dr. Nusrat Jahan",
      email: "nusrat@example.com",
      departmentSlug: "neurology",
      specialization: "Neurology",
      experienceYears: 11,
      licenseNumber: "BMDC-10003",
      clinicName: "Ibn Sina Diagnostic Center",
      clinicAddress: "House 48, Road 11, Banani",
      city: "Dhaka",
      area: "Banani",
      consultationFee: 1000,
      ratingAverage: 4.8,
      ratingCount: 30,
    }),
    await createDoctor({
      name: "Dr. Tanvir Ahmed",
      email: "tanvir@example.com",
      departmentSlug: "pediatrics",
      specialization: "Pediatrics",
      experienceYears: 8,
      licenseNumber: "BMDC-10004",
      clinicName: "Chattogram Children's Clinic",
      clinicAddress: "Agrabad Commercial Area",
      city: "Chattogram",
      area: "Agrabad",
      consultationFee: 600,
      ratingAverage: 4.7,
      ratingCount: 15,
    }),
    await createDoctor({
      name: "Dr. Farhana Islam",
      email: "farhana@example.com",
      departmentSlug: "dermatology",
      specialization: "Dermatology",
      experienceYears: 6,
      licenseNumber: "BMDC-10005",
      clinicName: "Skin & Care Clinic",
      clinicAddress: "Sector 7, Uttara",
      city: "Dhaka",
      area: "Uttara",
      consultationFee: 800,
      ratingAverage: 4.5,
      ratingCount: 12,
    }),
    await createDoctor({
      name: "Dr. Rezaul Karim",
      email: "rezaul@example.com",
      departmentSlug: "orthopedics",
      specialization: "Orthopedic Surgery",
      experienceYears: 20,
      licenseNumber: "BMDC-10006",
      clinicName: "Sylhet Bone & Joint Center",
      clinicAddress: "Zindabazar Main Road",
      city: "Sylhet",
      area: "Zindabazar",
      consultationFee: 900,
      ratingAverage: 4.4,
      ratingCount: 9,
    }),
    await createDoctor({
      name: "Dr. Sabrina Chowdhury",
      email: "sabrina@example.com",
      departmentSlug: "general-medicine",
      specialization: "Internal Medicine",
      experienceYears: 9,
      licenseNumber: "BMDC-10007",
      clinicName: "Dhaka Community Clinic",
      clinicAddress: "Mirpur 10 Circle",
      city: "Dhaka",
      area: "Mirpur",
      consultationFee: 500,
      ratingAverage: 4.9,
      ratingCount: 60,
    }),
    // Not approved — must never appear in the public catalog.
    await createDoctor({
      name: "Dr. Imran Hossain",
      email: "imran@example.com",
      departmentSlug: "cardiology",
      specialization: "Cardiology",
      experienceYears: 4,
      licenseNumber: "BMDC-10008",
      clinicName: "New Heart Clinic",
      clinicAddress: "Road 3, Dhanmondi",
      city: "Dhaka",
      area: "Dhanmondi",
      consultationFee: 700,
      ratingAverage: 4.2,
      ratingCount: 5,
      verificationStatus: "pending",
    }),
    await createDoctor({
      name: "Dr. Rejected Applicant",
      email: "rejected@example.com",
      departmentSlug: "neurology",
      specialization: "Neurology",
      experienceYears: 3,
      licenseNumber: "BMDC-10009",
      clinicName: "Unverified Neuro Clinic",
      clinicAddress: "Gulshan 2",
      city: "Dhaka",
      area: "Gulshan",
      consultationFee: 400,
      ratingAverage: 5,
      ratingCount: 1,
      verificationStatus: "rejected",
    })
  );
});

describe("seedDepartments", () => {
  it("creates the six default departments and is idempotent", async () => {
    const secondRun = await seedDepartments();
    expect(secondRun).toEqual({ created: 0, updated: 6, total: 6 });
    expect(await Department.countDocuments()).toBe(6);

    const names = (await Department.find().sort({ sortOrder: 1 })).map((d) => d.name);
    expect(names).toEqual([
      "Cardiology",
      "Neurology",
      "Pediatrics",
      "Dermatology",
      "Orthopedics",
      "General Medicine",
    ]);
  });
});

describe("GET /api/departments", () => {
  it("returns active departments with counts of approved doctors only", async () => {
    const res = await request(app).get("/api/departments");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(6);
    expect(res.body.data[0]).toMatchObject({
      name: "Cardiology",
      slug: "cardiology",
      doctorCount: 2,
    });
    const neurology = res.body.data.find((d: { slug: string }) => d.slug === "neurology");
    expect(neurology.doctorCount).toBe(1);
  });
});

describe("GET /api/doctors (Challenge 4: compound query, pagination & filtering)", () => {
  it("lists only approved doctors, sorted by rating by default with pagination meta", async () => {
    const res = await request(app).get("/api/doctors");

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(7);
    expect(res.body.meta).toEqual({
      page: 1,
      limit: 9,
      total: 7,
      totalPages: 1,
      hasNextPage: false,
      hasPrevPage: false,
    });

    const names = res.body.data.map((d: { name: string }) => d.name);
    expect(names).not.toContain("Dr. Imran Hossain");
    expect(names).not.toContain("Dr. Rejected Applicant");
    // Both 4.9-rated doctors come first; the one with more ratings wins the tie.
    expect(names[0]).toBe("Dr. Sabrina Chowdhury");
    expect(names[1]).toBe("Dr. Ayesha Rahman");
    expect(names[2]).toBe("Dr. Nusrat Jahan");

    const first = res.body.data.find(
      (d: { name: string }) => d.name === "Dr. Ayesha Rahman"
    );
    expect(first).toMatchObject({
      name: "Dr. Ayesha Rahman",
      profileImage: "https://i.ibb.co/demo/ayesha.png",
      specialization: "Interventional Cardiology",
      qualifications: "MBBS, MD (Cardiology)",
      experienceYears: 14,
      licenseNumber: "BMDC-10001",
      clinicName: "Labaid Cardiac Center",
      city: "Dhaka",
      area: "Dhanmondi",
      consultationFee: 900,
      ratingAverage: 4.9,
      ratingCount: 42,
      verifiedBadge: true,
    });
    expect(first.department).toMatchObject({ name: "Cardiology", slug: "cardiology" });
    expect(first).not.toHaveProperty("licenseDocumentUrl");
    expect(first).not.toHaveProperty("verificationNote");
    expect(first).not.toHaveProperty("passwordHash");
  });

  it("combines department, fee range and city filters (compound query)", async () => {
    const res = await request(app)
      .get("/api/doctors")
      .query({ department: "cardiology", minFee: "1100", maxFee: "1600", city: "Dhaka" });

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].name).toBe("Dr. Kamrul Hasan");
    expect(res.body.meta.total).toBe(1);

    // Raising the upper fee bound includes the second Dhaka cardiologist.
    const wider = await request(app)
      .get("/api/doctors")
      .query({ department: "cardiology", minFee: "800", maxFee: "1600", city: "Dhaka" });
    expect(wider.body.data.map((d: { name: string }) => d.name)).toEqual([
      "Dr. Ayesha Rahman",
      "Dr. Kamrul Hasan",
    ]);

    // Adding a lower bound that excludes the cheaper doctor.
    const onlyExpensive = await request(app)
      .get("/api/doctors")
      .query({ department: "cardiology", minFee: "1000" });
    expect(onlyExpensive.body.data.map((d: { name: string }) => d.name)).toEqual([
      "Dr. Kamrul Hasan",
    ]);
  });

  it("accepts a department ObjectId as well as a slug, and returns an empty page for unknown departments", async () => {
    const cardiology = await Department.findOne({ slug: "cardiology" });
    const byId = await request(app)
      .get("/api/doctors")
      .query({ department: cardiology!._id.toString(), sort: "fee_asc" });
    expect(byId.status).toBe(200);
    expect(byId.body.data.map((d: { name: string }) => d.name)).toEqual([
      "Dr. Ayesha Rahman",
      "Dr. Kamrul Hasan",
    ]);

    const unknown = await request(app).get("/api/doctors").query({ department: "astrology" });
    expect(unknown.status).toBe(200);
    expect(unknown.body.data).toEqual([]);
    expect(unknown.body.meta.total).toBe(0);
  });

  it("filters by city and by free-text location", async () => {
    const dhaka = await request(app).get("/api/doctors").query({ city: "dhaka", sort: "fee_asc" });
    expect(dhaka.body.data).toHaveLength(5);
    expect(dhaka.body.data.every((d: { city: string }) => d.city === "Dhaka")).toBe(true);

    const banani = await request(app).get("/api/doctors").query({ location: "banani" });
    expect(banani.body.data.map((d: { name: string }) => d.name)).toEqual(["Dr. Nusrat Jahan"]);

    const sylhet = await request(app).get("/api/doctors").query({ location: "Sylhet" });
    expect(sylhet.body.data.map((d: { name: string }) => d.name)).toEqual(["Dr. Rezaul Karim"]);
  });

  it("searches by doctor name, specialization, clinic and multi-word queries", async () => {
    const byName = await request(app).get("/api/doctors").query({ q: "ayesha" });
    expect(byName.body.data).toHaveLength(1);
    expect(byName.body.data[0].name).toBe("Dr. Ayesha Rahman");

    const bySpecialization = await request(app).get("/api/doctors").query({ q: "electrophysiology" });
    expect(bySpecialization.body.data.map((d: { name: string }) => d.name)).toEqual([
      "Dr. Kamrul Hasan",
    ]);

    const byClinic = await request(app).get("/api/doctors").query({ q: "children's clinic" });
    expect(byClinic.body.data.map((d: { name: string }) => d.name)).toEqual(["Dr. Tanvir Ahmed"]);

    const multiWord = await request(app).get("/api/doctors").query({ q: "cardiologist dhaka" });
    // "cardiologist" does not literally appear, so nothing matches.
    expect(multiWord.body.data).toHaveLength(0);

    const twoTokens = await request(app).get("/api/doctors").query({ q: "ayesha dhanmondi" });
    expect(twoTokens.body.data.map((d: { name: string }) => d.name)).toEqual(["Dr. Ayesha Rahman"]);
  });

  it("treats regex characters in the search text as plain text", async () => {
    const res = await request(app).get("/api/doctors").query({ q: ".*" });
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
    expect(res.body.meta.total).toBe(0);
  });

  it("supports every sort option", async () => {
    const feeAsc = await request(app).get("/api/doctors").query({ sort: "fee_asc" });
    expect(feeAsc.body.data.map((d: { consultationFee: number }) => d.consultationFee)).toEqual([
      500, 600, 800, 900, 900, 1000, 1500,
    ]);

    const feeDesc = await request(app).get("/api/doctors").query({ sort: "fee_desc" });
    expect(feeDesc.body.data[0].name).toBe("Dr. Kamrul Hasan");

    const experience = await request(app).get("/api/doctors").query({ sort: "experience" });
    expect(experience.body.data[0].name).toBe("Dr. Rezaul Karim");
    expect(experience.body.data[1].name).toBe("Dr. Kamrul Hasan");

    const newest = await request(app).get("/api/doctors").query({ sort: "newest" });
    expect(newest.body.data[0].name).toBe("Dr. Sabrina Chowdhury");
  });

  it("paginates with .skip() and .limit() without duplicating or dropping doctors", async () => {
    const page1 = await request(app).get("/api/doctors").query({ limit: "3", page: "1" });
    expect(page1.body.data).toHaveLength(3);
    expect(page1.body.meta).toEqual({
      page: 1,
      limit: 3,
      total: 7,
      totalPages: 3,
      hasNextPage: true,
      hasPrevPage: false,
    });

    const page2 = await request(app).get("/api/doctors").query({ limit: "3", page: "2" });
    expect(page2.body.data).toHaveLength(3);
    expect(page2.body.meta).toMatchObject({ page: 2, hasNextPage: true, hasPrevPage: true });

    const page3 = await request(app).get("/api/doctors").query({ limit: "3", page: "3" });
    expect(page3.body.data).toHaveLength(1);
    expect(page3.body.meta).toMatchObject({ page: 3, totalPages: 3, hasNextPage: false, hasPrevPage: true });

    const page4 = await request(app).get("/api/doctors").query({ limit: "3", page: "4" });
    expect(page4.body.data).toHaveLength(0);
    expect(page4.body.meta).toMatchObject({ page: 4, totalPages: 3, hasNextPage: false, hasPrevPage: true });

    const allIds = [...page1.body.data, ...page2.body.data, ...page3.body.data].map(
      (d: { id: string }) => d.id
    );
    expect(new Set(allIds).size).toBe(7);
  });

  it("combines filters with sorting and pagination together", async () => {
    const res = await request(app).get("/api/doctors").query({
      city: "Dhaka",
      minFee: "500",
      maxFee: "1000",
      sort: "fee_desc",
      limit: "2",
      page: "1",
    });

    expect(res.status).toBe(200);
    // Dhaka doctors in range: Ayesha 900, Farhana 800, Nusrat 1000, Sabrina 500.
    expect(res.body.meta).toEqual({
      page: 1,
      limit: 2,
      total: 4,
      totalPages: 2,
      hasNextPage: true,
      hasPrevPage: false,
    });
    expect(res.body.data.map((d: { name: string }) => d.name)).toEqual([
      "Dr. Nusrat Jahan",
      "Dr. Ayesha Rahman",
    ]);
  });

  it("rejects invalid filter and pagination values with clear errors", async () => {
    const badFee = await request(app).get("/api/doctors").query({ minFee: "abc" });
    expect(badFee.status).toBe(400);
    expect(badFee.body.code).toBe("VALIDATION_ERROR");
    expect(badFee.body.errors[0].field).toBe("minFee");

    const negative = await request(app).get("/api/doctors").query({ maxFee: "-10" });
    expect(negative.status).toBe(400);

    const inverted = await request(app).get("/api/doctors").query({ minFee: "1500", maxFee: "500" });
    expect(inverted.status).toBe(400);
    expect(inverted.body.errors[0]).toMatchObject({ field: "maxFee" });

    const badPage = await request(app).get("/api/doctors").query({ page: "0" });
    expect(badPage.status).toBe(400);

    const tooMany = await request(app).get("/api/doctors").query({ limit: "500" });
    expect(tooMany.status).toBe(400);

    const badSort = await request(app).get("/api/doctors").query({ sort: "cheapest" });
    expect(badSort.status).toBe(400);
  });
});

describe("GET /api/doctors/:id", () => {
  it("returns the public profile of an approved doctor", async () => {
    const approved = seededDoctors[0]!.doctor;
    const res = await request(app).get(`/api/doctors/${approved._id.toString()}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: approved._id.toString(),
      name: "Dr. Ayesha Rahman",
      clinicName: "Labaid Cardiac Center",
      consultationFee: 900,
    });
    expect(res.body.data).not.toHaveProperty("licenseDocumentUrl");
    expect(res.body.data).not.toHaveProperty("verificationNote");
  });

  it("hides pending and rejected doctors, and returns 404 for unknown ids", async () => {
    const pending = seededDoctors[7]!.doctor;
    const pendingRes = await request(app).get(`/api/doctors/${pending._id.toString()}`);
    expect(pendingRes.status).toBe(404);
    expect(pendingRes.body.code).toBe("DOCTOR_NOT_FOUND");

    const invalid = await request(app).get("/api/doctors/not-an-id");
    expect(invalid.status).toBe(404);

    const missing = await request(app).get("/api/doctors/64b7f1a2c3d4e5f6a7b8c9d0");
    expect(missing.status).toBe(404);
  });
});

describe("GET /api/stats", () => {
  it("derives platform metrics from approved doctors only", async () => {
    const res = await request(app).get("/api/stats");

    expect(res.status).toBe(200);
    // Approved: 7 doctors, 3 cities, 7 clinics, reviews 42+20+30+15+12+9+60 = 188.
    expect(res.body.data).toMatchObject({
      doctors: 7,
      departments: 6,
      cities: 3,
      clinics: 7,
      totalReviews: 188,
    });
    // Weighted average: (4.9*42 + 4.6*20 + 4.8*30 + 4.7*15 + 4.5*12 + 4.4*9 + 4.9*60) / 188
    expect(res.body.data.averageRating).toBeCloseTo(4.8, 1);
  });

  it("returns zeros when no doctor is approved yet", async () => {
    await Doctor.deleteMany({});
    const res = await request(app).get("/api/stats");
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      doctors: 0,
      departments: 6,
      cities: 0,
      clinics: 0,
      averageRating: 0,
      totalReviews: 0,
    });
  });
});

describe("GET /api/clinics", () => {
  it("groups approved doctors by clinic and lists covered cities", async () => {
    const res = await request(app).get("/api/clinics");

    expect(res.status).toBe(200);
    const { clinics, cities } = res.body.data as {
      clinics: Array<{
        name: string;
        city: string;
        area: string | null;
        departments: Array<{ slug: string }>;
        doctors: Array<{ name: string }>;
      }>;
      cities: string[];
    };

    expect(cities).toEqual(["Chattogram", "Dhaka", "Sylhet"]);
    expect(clinics).toHaveLength(7);
    const clinicNames = clinics.map((c) => c.name);
    expect(clinicNames).not.toContain("New Heart Clinic");
    expect(clinicNames).not.toContain("Unverified Neuro Clinic");

    const chattogram = clinics.find((c) => c.city === "Chattogram");
    expect(chattogram).toMatchObject({
      name: "Chattogram Children's Clinic",
      area: "Agrabad",
      departments: [{ name: "Pediatrics", slug: "pediatrics" }],
      doctors: [{ name: "Dr. Tanvir Ahmed" }],
    });
  });
});
