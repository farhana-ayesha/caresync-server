import mongoose, { Schema, type HydratedDocument, type Model, type Types } from "mongoose";

export const PAYMENT_RECORD_STATUSES = ["pending", "paid", "failed", "cancelled"] as const;
export type PaymentRecordStatus = (typeof PAYMENT_RECORD_STATUSES)[number];

export const PAYMENT_PROVIDERS = ["sslcommerz"] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

export const PAYMENT_CURRENCY = "BDT" as const;

export interface IPayment {
  appointment: Types.ObjectId;
  patient: Types.ObjectId;
  doctor: Types.ObjectId;
  /** Amount charged for the consultation, copied from the appointment. */
  amount: number;
  currency: typeof PAYMENT_CURRENCY;
  provider: PaymentProvider;
  /** Unique transaction id sent to SSLCommerz. */
  tranId: string;
  status: PaymentRecordStatus;
  /** Issued once the payment is confirmed, e.g. CSR-1A2B3C4D5E. */
  receiptNumber?: string;
  /** SSLCommerz session key, kept internal. */
  gatewaySessionId?: string | null;
  /** Hosted checkout page URL returned by SSLCommerz, kept internal. */
  gatewayPageUrl?: string | null;
  valId?: string | null;
  bankTranId?: string | null;
  /** Status reported by the validation API, e.g. VALID. */
  gatewayStatus?: string | null;
  paymentMethod?: string | null;
  /** Safe, short explanation shown when a payment fails or is cancelled. */
  failureReason?: string | null;
  validatedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type PaymentDocument = HydratedDocument<IPayment>;

const paymentSchema = new Schema<IPayment>(
  {
    appointment: {
      type: Schema.Types.ObjectId,
      ref: "Appointment",
      required: true,
    },
    patient: { type: Schema.Types.ObjectId, ref: "User", required: true },
    doctor: { type: Schema.Types.ObjectId, ref: "Doctor", required: true },
    amount: { type: Number, required: true, min: 0, max: 1_000_000 },
    currency: {
      type: String,
      enum: [PAYMENT_CURRENCY],
      default: PAYMENT_CURRENCY,
      required: true,
    },
    provider: {
      type: String,
      enum: PAYMENT_PROVIDERS,
      default: "sslcommerz",
      required: true,
    },
    tranId: { type: String, required: true, unique: true, trim: true },
    status: {
      type: String,
      enum: PAYMENT_RECORD_STATUSES,
      default: "pending",
      required: true,
    },
    receiptNumber: { type: String, trim: true },
    gatewaySessionId: { type: String, default: null },
    gatewayPageUrl: { type: String, default: null },
    valId: { type: String, default: null },
    bankTranId: { type: String, default: null },
    gatewayStatus: { type: String, default: null },
    paymentMethod: { type: String, default: null },
    failureReason: { type: String, default: null, maxlength: 200 },
    validatedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Receipt numbers are only set on paid payments; the partial index keeps them unique.
paymentSchema.index(
  { receiptNumber: 1 },
  {
    unique: true,
    partialFilterExpression: { receiptNumber: { $type: "string" } },
  }
);
// Used to reuse an open payment session and when listing an appointment's payments.
paymentSchema.index({ appointment: 1, status: 1 });
// Used by the patient's payment history (newest first).
paymentSchema.index({ patient: 1, createdAt: -1 });

export const Payment: Model<IPayment> =
  (mongoose.models.Payment as Model<IPayment> | undefined) ??
  mongoose.model<IPayment>("Payment", paymentSchema);
