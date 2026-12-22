import { Router } from "express";
import { sendSuccess } from "../lib/api-response.js";
import { Department } from "../models/department.model.js";
import { Doctor } from "../models/doctor.model.js";
import type { PublicDepartment } from "../types/catalog.js";

export const departmentsRouter = Router();

// GET /api/departments — active departments with the number of approved doctors.
departmentsRouter.get("/", async (_req, res) => {
  const [departments, counts] = await Promise.all([
    Department.find({ isActive: true }).sort({ sortOrder: 1, name: 1 }),
    Doctor.aggregate<{ _id: unknown; count: number }>([
      { $match: { verificationStatus: "approved", ownerSuspended: { $ne: true } } },
      { $group: { _id: "$department", count: { $sum: 1 } } },
    ]),
  ]);

  const countByDepartment = new Map(
    counts.map((item) => [String(item._id), item.count])
  );

  const data: PublicDepartment[] = departments.map((department) => ({
    id: department._id.toString(),
    name: department.name,
    slug: department.slug,
    description: department.description,
    icon: department.icon,
    doctorCount: countByDepartment.get(department._id.toString()) ?? 0,
  }));

  return sendSuccess(res, { message: "Departments fetched", data });
});
