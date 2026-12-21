import { Router, type Request, type Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { env } from "../config/env.js";
import {
  AppError,
  buildPaginationMeta,
  sendSuccess,
} from "../lib/api-response.js";
import { PAYMENT_POPULATE, toPublicPayment } from "../lib/payments.js";
import { emptyToUndefined, paginationQuerySchema } from "../lib/query.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { Payment, PAYMENT_RECORD_STATUSES } from "../models/payment.model.js";
import { AUDIT_ACTIONS, writeAuditLog } from "../services/audit.service.js";
import { expireStaleAppointments } from "../services/appointment.service.js";
import {
  initiatePayment,
  processSuccessCallback,
  settleFailedPayment,
} from "../services/payment.service.js";
import { buildReceiptPdf } from "../services/receipt.service.js";

export const paymentsRouter = Router();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function clientBaseUrl(): string {
  return env.CLIENT_URL.replace(/\/+$/, "");
}

function paymentResultUrl(paymentId: string): string {
  return `${clientBaseUrl()}/payment/result?paymentId=${encodeURIComponent(paymentId)}`;
}

function paymentErrorResultUrl(reason: string): string {
  return `${clientBaseUrl()}/payment/result?error=${encodeURIComponent(reason)}`;
}

/** SSLCommerz posts form fields to callbacks but may also append query params. */
function collectCallbackParams(req: Request): Record<string, unknown> {
  const query = req.query as Record<string, unknown>;
  const body =
    typeof req.body === "object" && req.body !== null
      ? (req.body as Record<string, unknown>)
      : {};
  return { ...query, ...body };
}

function readParam(params: Record<string, unknown>, key: string): string {
  const value = params[key];
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value) && typeof value[0] === "string") {
    return value[0].trim();
  }
  return "";
}

function parsePaymentId(value: unknown): string {
  if (typeof value !== "string" || !mongoose.isValidObjectId(value)) {
    throw new AppError(404, "Payment not found", "PAYMENT_NOT_FOUND");
  }
  return value;
}

function clientMeta(req: Request) {
  return {
    ip: req.ip ?? null,
    userAgent: req.get("user-agent") ?? null,
  };
}

// ---------------------------------------------------------------------------
// Gateway callbacks / IPN
//
// These endpoints are called by SSLCommerz (or the customer's browser coming
// back from the gateway), so they are exempt from cookie/CSRF checks and from
// login. Nothing they send is trusted: a "success" is only accepted after the
// validation API confirms it (processSuccessCallback), and failure/cancel
// signals can only fail a still-pending payment and release its unpaid hold.
// ---------------------------------------------------------------------------

/**
 * Wraps a browser-facing callback so unexpected errors still land the user on
 * the result page instead of a raw JSON error page.
 */
async function redirectCallbackSafely(
  res: Response,
  run: () => Promise<void>
): Promise<void> {
  try {
    await run();
  } catch (error) {
    console.error("Payment callback failed:", error);
    if (res.headersSent) return;
    res.redirect(303, paymentErrorResultUrl("processing_error"));
  }
}

async function handleSuccessCallback(req: Request, res: Response): Promise<void> {
  await redirectCallbackSafely(res, async () => {
    const params = collectCallbackParams(req);
    const tranId = readParam(params, "tran_id");
    const valId = readParam(params, "val_id");
    if (!tranId) {
      res.redirect(303, paymentErrorResultUrl("invalid_callback"));
      return;
    }
    const result = await processSuccessCallback(tranId, valId);
    if (!result) {
      res.redirect(303, paymentErrorResultUrl("invalid_callback"));
      return;
    }
    res.redirect(303, paymentResultUrl(result.paymentId));
  });
}

async function handleFailCallback(req: Request, res: Response): Promise<void> {
  await redirectCallbackSafely(res, async () => {
    const params = collectCallbackParams(req);
    const tranId = readParam(params, "tran_id");
    if (!tranId) {
      res.redirect(303, paymentErrorResultUrl("invalid_callback"));
      return;
    }
    const result = await settleFailedPayment(
      tranId,
      "failed",
      "The payment was declined or failed at the gateway."
    );
    if (!result) {
      res.redirect(303, paymentErrorResultUrl("invalid_callback"));
      return;
    }
    res.redirect(303, paymentResultUrl(result.paymentId));
  });
}

async function handleCancelCallback(req: Request, res: Response): Promise<void> {
  await redirectCallbackSafely(res, async () => {
    const params = collectCallbackParams(req);
    const tranId = readParam(params, "tran_id");
    if (!tranId) {
      res.redirect(303, paymentErrorResultUrl("invalid_callback"));
      return;
    }
    const result = await settleFailedPayment(
      tranId,
      "cancelled",
      "The payment was cancelled at the gateway."
    );
    if (!result) {
      res.redirect(303, paymentErrorResultUrl("invalid_callback"));
      return;
    }
    res.redirect(303, paymentResultUrl(result.paymentId));
  });
}

/**
 * Server-to-server IPN. Replies with 2xx once the notification is handled and
 * with 5xx on transient problems (validation API unreachable, DB error) so
 * SSLCommerz retries the notification later.
 */
async function handleIpn(req: Request, res: Response): Promise<void> {
  const params = collectCallbackParams(req);
  const tranId = readParam(params, "tran_id");
  const valId = readParam(params, "val_id");
  const status = readParam(params, "status").toUpperCase();

  const reply = (statusCode: number, message: string): void => {
    res.status(statusCode).type("text/plain").send(message);
  };

  if (!tranId) {
    reply(400, "Invalid IPN request");
    return;
  }

  if (valId) {
    const result = await processSuccessCallback(tranId, valId);
    if (!result) {
      reply(404, "Unknown transaction");
      return;
    }
    if (result.outcome === "pending") {
      // Validation API was unreachable; ask the gateway to retry.
      reply(502, "Validation temporarily unavailable");
      return;
    }
    reply(200, "IPN processed");
    return;
  }

  if (status === "FAILED" || status === "INVALID_TRANSACTION") {
    const result = await settleFailedPayment(
      tranId,
      "failed",
      "The payment was declined or failed at the gateway."
    );
    if (!result) {
      reply(404, "Unknown transaction");
      return;
    }
    reply(200, "IPN processed");
    return;
  }

  if (status === "CANCELLED" || status === "CANCELED") {
    const result = await settleFailedPayment(
      tranId,
      "cancelled",
      "The payment was cancelled at the gateway."
    );
    if (!result) {
      reply(404, "Unknown transaction");
      return;
    }
    reply(200, "IPN processed");
    return;
  }

  // A success notification without val_id cannot be verified yet; ask for a retry.
  reply(502, "Validation temporarily unavailable");
}

paymentsRouter.post("/sslcommerz/success", handleSuccessCallback);
paymentsRouter.get("/sslcommerz/success", handleSuccessCallback);
paymentsRouter.post("/sslcommerz/fail", handleFailCallback);
paymentsRouter.get("/sslcommerz/fail", handleFailCallback);
paymentsRouter.post("/sslcommerz/cancel", handleCancelCallback);
paymentsRouter.get("/sslcommerz/cancel", handleCancelCallback);
paymentsRouter.post("/sslcommerz/ipn", handleIpn);
paymentsRouter.get("/sslcommerz/ipn", handleIpn);

// ---------------------------------------------------------------------------
// Patient & admin endpoints (session cookie required)
// ---------------------------------------------------------------------------

paymentsRouter.use(requireAuth);

const initPaymentSchema = z.object({
  appointmentId: z
    .string({ error: "Appointment is required" })
    .trim()
    .refine((value) => mongoose.isValidObjectId(value), "Invalid appointment id"),
});

const listPaymentsQuerySchema = paginationQuerySchema.extend({
  status: z.preprocess(
    emptyToUndefined,
    z
      .enum(PAYMENT_RECORD_STATUSES, { error: "Unknown payment status" })
      .optional()
  ),
});

// POST /api/payments/init — starts or reuses a hosted checkout session for one
// of the patient's pending, unpaid appointments.
paymentsRouter.post("/init", requireRole("user"), async (req, res) => {
  const input = initPaymentSchema.parse(req.body);
  const result = await initiatePayment(req.auth!.userId, input.appointmentId);
  return sendSuccess(res, {
    message: "Payment session ready. Complete the payment on the secure gateway page.",
    data: result,
  });
});

// GET /api/payments — the patient's own payment history, newest first.
paymentsRouter.get("/", requireRole("user"), async (req, res) => {
  const query = listPaymentsQuerySchema.parse(req.query);
  await expireStaleAppointments();

  const filter: Record<string, unknown> = { patient: req.auth!.userId };
  if (query.status) filter.status = query.status;

  const skip = (query.page - 1) * query.limit;
  const [payments, total] = await Promise.all([
    Payment.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .populate(PAYMENT_POPULATE),
    Payment.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: "Payments fetched",
    data: payments.map((payment) => toPublicPayment(payment)),
    meta: buildPaginationMeta(query.page, query.limit, total),
  });
});

// GET /api/payments/:id — a patient can view their own payment; an admin can
// view any payment for financial oversight (recorded in the audit log).
// Operators have no access.
paymentsRouter.get("/:id", requireRole("user", "admin"), async (req, res) => {
  const paymentId = parsePaymentId(req.params.id);
  const auth = req.auth!;
  await expireStaleAppointments();

  if (auth.role === "admin") {
    const payment = await Payment.findById(paymentId).populate(PAYMENT_POPULATE);
    if (!payment) {
      throw new AppError(404, "Payment not found", "PAYMENT_NOT_FOUND");
    }
    await writeAuditLog({
      actorId: auth.userId,
      actorRole: auth.role,
      action: AUDIT_ACTIONS.paymentViewed,
      entityType: "payment",
      entityId: payment._id.toString(),
      metadata: {
        tranId: payment.tranId,
        status: payment.status,
        receiptNumber: payment.receiptNumber ?? null,
      },
      ...clientMeta(req),
    });
    return sendSuccess(res, {
      message: "Payment fetched",
      data: toPublicPayment(payment, { includePatient: true }),
    });
  }

  const payment = await Payment.findOne({
    _id: paymentId,
    patient: auth.userId,
  }).populate(PAYMENT_POPULATE);
  if (!payment) {
    throw new AppError(404, "Payment not found", "PAYMENT_NOT_FOUND");
  }
  return sendSuccess(res, {
    message: "Payment fetched",
    data: toPublicPayment(payment),
  });
});

// GET /api/payments/:id/receipt — PDF receipt for a paid payment.
// Patients download their own receipts; admins may download any receipt for
// oversight (audited). Operators are rejected by requireRole with 403.
paymentsRouter.get(
  "/:id/receipt",
  requireRole("user", "admin"),
  async (req, res) => {
    const paymentId = parsePaymentId(req.params.id);
    const auth = req.auth!;
    const isAdmin = auth.role === "admin";

    const payment = isAdmin
      ? await Payment.findById(paymentId).populate(PAYMENT_POPULATE)
      : await Payment.findOne({ _id: paymentId, patient: auth.userId }).populate(
          PAYMENT_POPULATE
        );
    if (!payment) {
      throw new AppError(404, "Payment not found", "PAYMENT_NOT_FOUND");
    }
    if (payment.status !== "paid" || !payment.receiptNumber) {
      throw new AppError(
        409,
        "A receipt is available once the payment has been confirmed.",
        "RECEIPT_NOT_AVAILABLE"
      );
    }

    const publicPayment = toPublicPayment(payment, { includePatient: isAdmin });
    const patientInfo = isAdmin
      ? {
          name: publicPayment.patient?.name ?? "Patient",
          email: publicPayment.patient?.email ?? "",
        }
      : { name: req.user!.name, email: req.user!.email };

    // Record the oversight access before the receipt is generated/sent.
    if (isAdmin) {
      await writeAuditLog({
        actorId: auth.userId,
        actorRole: auth.role,
        action: AUDIT_ACTIONS.paymentReceiptDownloaded,
        entityType: "payment",
        entityId: payment._id.toString(),
        metadata: {
          tranId: payment.tranId,
          receiptNumber: payment.receiptNumber,
          appointmentId: publicPayment.appointment.id,
        },
        ...clientMeta(req),
      });
    }

    const pdf = await buildReceiptPdf({
      payment: publicPayment,
      patient: patientInfo,
    });
    const safeReceiptNumber = payment.receiptNumber.replace(/[^A-Za-z0-9-]/g, "");

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="caresync-receipt-${safeReceiptNumber}.pdf"`
    );
    res.setHeader("Content-Length", String(pdf.length));
    res.status(200).send(pdf);
  }
);
