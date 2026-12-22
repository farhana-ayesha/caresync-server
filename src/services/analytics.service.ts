import type { Types } from "mongoose";
import { Appointment } from "../models/appointment.model.js";
import type { DoctorDocument } from "../models/doctor.model.js";
import type {
  MonthlyAppointmentVolume,
  OperatorAnalytics,
} from "../types/analytics.js";

interface DoctorAggregateRow {
  doctorId: string;
  doctorName: string;
  totalAppointments: number;
  completedAppointments: number;
  cancelledAppointments: number;
  totalRevenue: number;
  monthlyVolume: MonthlyAppointmentVolume[];
  averageRating: number;
  ratingCount: number;
}

interface DoctorLookup {
  _id: Types.ObjectId;
}

/**
 * Builds the operator analytics dashboard data with one MongoDB aggregation
 * pipeline (Challenge 1):
 *  - $match  : only this doctor's own appointments
 *  - $group  : revenue and volume per month/status, then per month, then totals
 *  - $lookup : join the doctor document for name and patient feedback scores
 *  - $project: final response shape, with months sorted oldest first
 *
 * Revenue only counts paid, non-cancelled appointments.
 */
export async function getOperatorAnalytics(
  doctor: DoctorDocument
): Promise<OperatorAnalytics> {
  const rows = await Appointment.aggregate<
    DoctorAggregateRow & { doctor?: DoctorLookup }
  >([
    { $match: { doctor: doctor._id } },
    {
      $group: {
        _id: {
          doctor: "$doctor",
          month: { $substrBytes: ["$date", 0, 7] },
          status: "$status",
        },
        count: { $sum: 1 },
        revenue: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $eq: ["$paymentStatus", "paid"] },
                  { $ne: ["$status", "cancelled"] },
                ],
              },
              "$fee",
              0,
            ],
          },
        },
      },
    },
    {
      $group: {
        _id: { doctor: "$_id.doctor", month: "$_id.month" },
        appointments: { $sum: "$count" },
        completed: {
          $sum: { $cond: [{ $eq: ["$_id.status", "completed"] }, "$count", 0] },
        },
        cancelled: {
          $sum: { $cond: [{ $eq: ["$_id.status", "cancelled"] }, "$count", 0] },
        },
        revenue: { $sum: "$revenue" },
      },
    },
    {
      $group: {
        _id: "$_id.doctor",
        totalAppointments: { $sum: "$appointments" },
        completedAppointments: { $sum: "$completed" },
        cancelledAppointments: { $sum: "$cancelled" },
        totalRevenue: { $sum: "$revenue" },
        monthlyVolume: {
          $push: {
            month: "$_id.month",
            appointments: "$appointments",
            completed: "$completed",
            cancelled: "$cancelled",
            revenue: "$revenue",
          },
        },
      },
    },
    {
      $lookup: {
        from: "doctors",
        localField: "_id",
        foreignField: "_id",
        as: "doctor",
      },
    },
    { $unwind: "$doctor" },
    {
      $project: {
        _id: 0,
        doctorId: { $toString: "$_id" },
        doctorName: "$doctor.doctorName",
        totalAppointments: 1,
        completedAppointments: 1,
        cancelledAppointments: 1,
        totalRevenue: { $round: ["$totalRevenue", 2] },
        monthlyVolume: {
          $sortArray: { input: "$monthlyVolume", sortBy: { month: 1 } },
        },
        averageRating: { $round: ["$doctor.ratingAverage", 1] },
        ratingCount: "$doctor.ratingCount",
      },
    },
  ]);

  const row = rows[0];
  if (!row) {
    return {
      doctorId: doctor._id.toString(),
      doctorName: doctor.doctorName,
      totalAppointments: 0,
      completedAppointments: 0,
      cancelledAppointments: 0,
      totalRevenue: 0,
      averageRating: Math.round(doctor.ratingAverage * 10) / 10,
      ratingCount: doctor.ratingCount,
      monthlyVolume: [],
    };
  }

  return {
    doctorId: row.doctorId,
    doctorName: row.doctorName,
    totalAppointments: row.totalAppointments,
    completedAppointments: row.completedAppointments,
    cancelledAppointments: row.cancelledAppointments,
    totalRevenue: row.totalRevenue,
    averageRating: row.averageRating,
    ratingCount: row.ratingCount,
    monthlyVolume: row.monthlyVolume,
  };
}
