export interface MonthlyAppointmentVolume {
  /** Consultation month formatted as YYYY-MM. */
  month: string;
  appointments: number;
  completed: number;
  cancelled: number;
  /** Paid consultation fees for non-cancelled appointments in this month. */
  revenue: number;
}

export interface OperatorAnalytics {
  doctorId: string;
  doctorName: string;
  totalAppointments: number;
  completedAppointments: number;
  cancelledAppointments: number;
  /** Sum of fees for paid, non-cancelled appointments. */
  totalRevenue: number;
  averageRating: number;
  ratingCount: number;
  monthlyVolume: MonthlyAppointmentVolume[];
}
