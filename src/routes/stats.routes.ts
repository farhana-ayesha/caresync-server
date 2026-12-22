import { Router } from "express";
import { sendSuccess } from "../lib/api-response.js";
import { Department } from "../models/department.model.js";
import { Doctor } from "../models/doctor.model.js";

export const statsRouter = Router();

interface CatalogStatsAggregate {
  _id: null;
  doctors: number;
  ratingWeightedSum: number;
  totalReviews: number;
  cities: string[];
  clinics: Array<{ name: string; address: string; city: string; area: string }>;
}

// GET /api/stats — public trust metrics derived from real database records.
statsRouter.get("/", async (_req, res) => {
  const [departments, aggregateResult] = await Promise.all([
    Department.countDocuments({ isActive: true }),
    Doctor.aggregate<CatalogStatsAggregate>([
      {
        $match: {
          verificationStatus: "approved",
          ownerSuspended: { $ne: true },
        },
      },
      {
        $group: {
          _id: null,
          doctors: { $sum: 1 },
          ratingWeightedSum: {
            $sum: { $multiply: ["$ratingAverage", "$ratingCount"] },
          },
          totalReviews: { $sum: "$ratingCount" },
          cities: { $addToSet: "$city" },
          clinics: {
            $addToSet: {
              name: "$clinicName",
              address: "$clinicAddress",
              city: "$city",
              area: { $ifNull: ["$area", ""] },
            },
          },
        },
      },
    ]),
  ]);

  const stats = aggregateResult[0];
  const totalReviews = stats?.totalReviews ?? 0;
  const averageRating =
    stats && totalReviews > 0
      ? Math.round((stats.ratingWeightedSum / totalReviews) * 10) / 10
      : 0;

  return sendSuccess(res, {
    message: "Platform stats fetched",
    data: {
      doctors: stats?.doctors ?? 0,
      departments,
      cities: stats?.cities.length ?? 0,
      clinics: stats?.clinics.length ?? 0,
      averageRating,
      totalReviews,
    },
  });
});
