import { Router } from "express";
import { sendSuccess } from "../lib/api-response.js";
import { getDoctorForUser } from "../lib/doctor-access.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { getOperatorAnalytics } from "../services/analytics.service.js";

export const analyticsRouter = Router();

// Analytics are private to the logged-in operator (Challenge 3).
analyticsRouter.use(requireAuth, requireRole("operator"));

// GET /api/analytics/operator — the operator's own earnings and volume stats.
analyticsRouter.get("/operator", async (req, res) => {
  const doctor = await getDoctorForUser(req.auth!.userId);
  const analytics = await getOperatorAnalytics(doctor);

  return sendSuccess(res, {
    message: "Operator analytics fetched",
    data: analytics,
  });
});
