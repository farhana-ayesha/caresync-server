import request, { type Response as SupertestResponse } from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { AppError } from "../src/lib/api-response.js";
import { AuditLog } from "../src/models/audit-log.model.js";
import { Appointment } from "../src/models/appointment.model.js";
import { Payment } from "../src/models/payment.model.js";
import { Slot } from "../src/models/slot.model.js";
import { expireStaleAppointments } from "../src/services/appointment.service.js";
import {
  buildReceiptPdf,
  buildReceiptSections,
  formatReceiptAmount,
  toAscii,
} from "../src/services/receipt.service.js";
import {
  sslcommerzGateway,
  type ValidatedGatewayPayment,
} from "../src/services/sslcommerz.service.js";
import type { PublicPayment } from "../src/types/payment.js";
import type { RegisteredUser } from "./helpers/auth.js";
import {
  authHeaders,
  createAdminSession,
  createOperatorWithDoctor,
  createPatient,
  postSlot,
  seedCatalog,
  type OperatorFixture,
  type SlotOverrides,
} from "./helpers/booking.js";
import { setupTestDatabase } from "./helpers/test-db.js";

setupTestDatabase();

const app = createApp();

const SYMPTOMS = "Chest tightness and shortness of breath for two days";
const SECRET_SYMPTOMS = "CONFIDENTIAL-SYMPTOM-TEXT-12345";
const CLIENT_URL = "http://localhost:3000";
const GATEWAY_PAGE_URL = "https://sandbox.sslcommerz.com/gwprocess/v4/session-001";

let doctor: OperatorFixture;
let patientOne: RegisteredUser;
let patientTwo: RegisteredUser;

interface PaymentInitBody {
  paymentId: string;
  tranId: string;
  amount: number;
  currency: string;
  gatewayUrl: string;
}

function addMinutes(time: string, minutes: number): string {
  const [hours, mins] = time.split(":").map(Number);
  const total = ((hours ?? 0) * 60 + (mins ?? 0) + minutes) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

async function createSlot(
  overrides: SlotOverrides = {},
  fixture: OperatorFixture = doctor
): Promise<string> {
  const payload: SlotOverrides = {
    ...overrides,
    ...(overrides.startTime && !overrides.endTime
      ? { endTime: addMinutes(overrides.startTime, 30) }
      : {}),
  };
  const res = await postSlot(app, fixture.session, payload);
  if (res.status !== 201) {
    throw new Error(`Slot creation failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data.id as string;
}

async function book(
  patient: { cookie: string; csrfToken: string },
  slotId: string,
  symptoms = SYMPTOMS
): Promise<string> {
  const res = await request(app)
    .post("/api/appointments")
    .set(authHeaders(patient))
    .send({ slotId, symptoms });
  if (res.status !== 201) {
    throw new Error(`Booking failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data.id as string;
}

/** Books a slot with an optional time override and returns the appointment id. */
async function bookAt(
  patient: RegisteredUser,
  startTime: string,
  symptoms = SYMPTOMS
): Promise<{ appointmentId: string; slotId: string }> {
  const slotId = await createSlot({ startTime });
  const appointmentId = await book(patient, slotId, symptoms);
  return { appointmentId, slotId };
}

function initPayment(
  patient: { cookie: string; csrfToken: string },
  appointmentId: string
) {
  return request(app)
    .post("/api/payments/init")
    .set(authHeaders(patient))
    .send({ appointmentId });
}

async function startPayment(
  patient: { cookie: string; csrfToken: string },
  appointmentId: string
): Promise<PaymentInitBody> {
  const res = await initPayment(patient, appointmentId);
  if (res.status !== 200) {
    throw new Error(`Payment init failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data as PaymentInitBody;
}

function mockValidation(
  init: PaymentInitBody,
  overrides: Partial<ValidatedGatewayPayment> = {}
): void {
  vi.mocked(sslcommerzGateway.validate).mockResolvedValue({
    status: "VALID",
    tranId: init.tranId,
    valId: "VAL-123456",
    bankTranId: "BANK-998877",
    amount: init.amount,
    currency: "BDT",
    paymentMethod: "VISA-Dutch Bangla",
    valueA: init.paymentId,
    ...overrides,
  });
}

function postSuccess(fields: Record<string, string>) {
  return request(app)
    .post("/api/payments/sslcommerz/success")
    .type("form")
    .send(fields);
}

function postFail(fields: Record<string, string>) {
  return request(app).post("/api/payments/sslcommerz/fail").type("form").send(fields);
}

function postCancel(fields: Record<string, string>) {
  return request(app).post("/api/payments/sslcommerz/cancel").type("form").send(fields);
}

function postIpn(fields: Record<string, string>) {
  return request(app).post("/api/payments/sslcommerz/ipn").type("form").send(fields);
}

async function getPayment(paymentId: string) {
  const payment = await Payment.findById(paymentId);
  if (!payment) throw new Error("Payment not found in database");
  return payment;
}

async function getAppointment(appointmentId: string) {
  const appointment = await Appointment.findById(appointmentId);
  if (!appointment) throw new Error("Appointment not found in database");
  return appointment;
}

/** Books a slot, starts a payment and returns the ids involved. */
async function startBookingPayment(
  patient: RegisteredUser,
  options: { startTime?: string; symptoms?: string; fee?: number } = {}
) {
  const slotId = await createSlot({
    ...(options.startTime ? { startTime: options.startTime } : {}),
    ...(options.fee !== undefined ? { consultationFee: options.fee } : {}),
  });
  const appointmentId = await book(patient, slotId, options.symptoms ?? SYMPTOMS);
  const init = await startPayment(patient, appointmentId);
  return { slotId, appointmentId, init };
}

function expectPaidState(
  payment: Awaited<ReturnType<typeof getPayment>>,
  appointment: Awaited<ReturnType<typeof getAppointment>>
): void {
  expect(payment.status).toBe("paid");
  expect(payment.receiptNumber).toMatch(/^CSR-[0-9A-F]{10}$/);
  expect(payment.validatedAt).toBeInstanceOf(Date);
  expect(appointment.status).toBe("confirmed");
  expect(appointment.paymentStatus).toBe("paid");
  expect(appointment.holdExpiresAt).toBeNull();
}

async function expectSlotStatus(
  slotId: string,
  status: "available" | "booked"
): Promise<void> {
  const slot = await Slot.findById(slotId);
  expect(slot?.status).toBe(status);
  if (status === "available") {
    expect(slot?.heldBy).toBeNull();
    expect(slot?.lockToken).toBeNull();
    expect(slot?.lockExpiresAt).toBeNull();
  } else {
    expect(slot?.lockToken).toBeNull();
    expect(slot?.lockExpiresAt).toBeNull();
  }
}

function binaryParser(
  res: SupertestResponse,
  callback: (error: Error | null, body: Buffer) => void
): void {
  const chunks: Buffer[] = [];
  res.on("data", (chunk: Buffer) => chunks.push(chunk));
  res.on("end", () => callback(null, Buffer.concat(chunks)));
}

function downloadReceipt(
  session: { cookie: string; csrfToken: string } | null,
  paymentId: string
) {
  const req = request(app).get(`/api/payments/${paymentId}/receipt`);
  if (session) req.set(authHeaders(session));
  return req.buffer(true).parse(binaryParser);
}

beforeEach(async () => {
  await seedCatalog();
  doctor = await createOperatorWithDoctor(app, {
    email: "doctor.a@example.com",
    name: "Dr. Ayesha Rahman",
    consultationFee: 800,
  });
  patientOne = await createPatient(app, "patient.one@example.com", "Rafiq Ahmed");
  patientTwo = await createPatient(app, "patient.two@example.com", "Shamima Nasrin");

  vi.spyOn(sslcommerzGateway, "isConfigured").mockReturnValue(true);
  vi.spyOn(sslcommerzGateway, "initiate").mockResolvedValue({
    sessionId: "session-001",
    gatewayPageUrl: GATEWAY_PAGE_URL,
  });
  vi.spyOn(sslcommerzGateway, "validate");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Payment access control (Challenge 3)", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const id = "64b7f1a2c3d4e5f6a7b8c9d0";
    const responses = await Promise.all([
      request(app).post("/api/payments/init").send({ appointmentId: id }),
      request(app).get("/api/payments"),
      request(app).get(`/api/payments/${id}`),
      request(app).get(`/api/payments/${id}/receipt`),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("UNAUTHORIZED");
    }
  });

  it("blocks operators from every payment endpoint", async () => {
    const { appointmentId, init } = await startBookingPayment(patientOne);
    const operator = doctor.session;

    const responses = await Promise.all([
      initPayment(operator, appointmentId),
      request(app).get("/api/payments").set(authHeaders(operator)),
      request(app)
        .get(`/api/payments/${init.paymentId}`)
        .set(authHeaders(operator)),
      request(app)
        .get(`/api/payments/${init.paymentId}/receipt`)
        .set(authHeaders(operator)),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("FORBIDDEN");
    }
  });

  it("does not let admins start payments or use the patient payment list", async () => {
    const admin = await createAdminSession(app);
    const { appointmentId } = await startBookingPayment(patientOne);

    const init = await initPayment(admin, appointmentId);
    expect(init.status).toBe(403);
    expect(init.body.code).toBe("FORBIDDEN");

    const list = await request(app).get("/api/payments").set(authHeaders(admin));
    expect(list.status).toBe(403);
    expect(list.body.code).toBe("FORBIDDEN");
  });

  it("returns 404 for unknown or malformed payment ids", async () => {
    const missing = "64b7f1a2c3d4e5f6a7b8c9d0";
    const responses = await Promise.all([
      request(app).get(`/api/payments/${missing}`).set(authHeaders(patientOne)),
      request(app).get(`/api/payments/${missing}/receipt`).set(authHeaders(patientOne)),
      request(app).get("/api/payments/not-an-id").set(authHeaders(patientOne)),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(404);
      expect(res.body.code).toBe("PAYMENT_NOT_FOUND");
    }
  });
});

describe("Starting a payment (POST /api/payments/init)", () => {
  it("returns 503 and creates no payment record when SSLCommerz is not configured", async () => {
    const { appointmentId } = await bookAt(patientOne, "09:00");
    vi.mocked(sslcommerzGateway.isConfigured).mockReturnValueOnce(false);

    const res = await initPayment(patientOne, appointmentId);
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("PAYMENT_GATEWAY_NOT_CONFIGURED");
    expect(await Payment.countDocuments()).toBe(0);
    expect(sslcommerzGateway.initiate).not.toHaveBeenCalled();
  });

  it("validates the appointment id and only allows the owning patient", async () => {
    const { appointmentId } = await bookAt(patientOne, "09:00");

    const invalid = await initPayment(patientOne, "not-an-id");
    expect(invalid.status).toBe(400);
    expect(invalid.body.code).toBe("VALIDATION_ERROR");

    const unknown = await initPayment(patientOne, "64b7f1a2c3d4e5f6a7b8c9d0");
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe("APPOINTMENT_NOT_FOUND");

    const otherPatient = await initPayment(patientTwo, appointmentId);
    expect(otherPatient.status).toBe(404);
    expect(otherPatient.body.code).toBe("APPOINTMENT_NOT_FOUND");
    expect(await Payment.countDocuments()).toBe(0);
  });

  it("creates a pending payment with a hosted checkout URL and reuses the open session", async () => {
    const { appointmentId } = await bookAt(patientOne, "09:00");

    const first = await startPayment(patientOne, appointmentId);
    expect(first.paymentId).toMatch(/^[a-f0-9]{24}$/);
    expect(first.tranId).toMatch(/^CS-[A-Z0-9]+-[A-F0-9]{16}$/);
    expect(first.tranId.length).toBeLessThanOrEqual(30);
    expect(first.amount).toBe(800);
    expect(first.currency).toBe("BDT");
    expect(first.gatewayUrl).toBe(GATEWAY_PAGE_URL);

    const stored = await getPayment(first.paymentId);
    expect(stored.status).toBe("pending");
    expect(stored.provider).toBe("sslcommerz");
    expect(stored.amount).toBe(800);
    expect(stored.gatewaySessionId).toBe("session-001");
    expect(stored.gatewayPageUrl).toBe(GATEWAY_PAGE_URL);

    // The appointment and slot are untouched until the gateway confirms payment.
    const appointment = await getAppointment(appointmentId);
    expect(appointment.status).toBe("pending");
    expect(appointment.paymentStatus).toBe("unpaid");
    expect(appointment.holdExpiresAt).not.toBeNull();

    const initiate = vi.mocked(sslcommerzGateway.initiate);
    expect(initiate).toHaveBeenCalledTimes(1);
    const call = initiate.mock.calls[0]?.[0];
    expect(call?.paymentId).toBe(first.paymentId);
    expect(call?.tranId).toBe(first.tranId);
    expect(call?.amount).toBe(800);
    expect(call?.customer).toEqual({
      name: "Rafiq Ahmed",
      email: "patient.one@example.com",
      phone: null,
    });
    expect(call?.productName).toContain("Dr. Ayesha Rahman");
    expect(call?.callbackBaseUrl).toBe(CLIENT_URL);

    // Calling init again within the hold window reuses the same session.
    const second = await startPayment(patientOne, appointmentId);
    expect(second.paymentId).toBe(first.paymentId);
    expect(second.tranId).toBe(first.tranId);
    expect(second.gatewayUrl).toBe(GATEWAY_PAGE_URL);
    expect(initiate).toHaveBeenCalledTimes(1);
    expect(await Payment.countDocuments()).toBe(1);
  });

  it("refuses cancelled, paid or hold-expired appointments", async () => {
    // Cancelled by the patient.
    const first = await startBookingPayment(patientOne, { startTime: "09:00" });
    const cancelled = await request(app)
      .post(`/api/appointments/${first.appointmentId}/cancel`)
      .set(authHeaders(patientOne))
      .send({});
    expect(cancelled.status).toBe(200);

    const afterCancel = await initPayment(patientOne, first.appointmentId);
    expect(afterCancel.status).toBe(409);
    expect(afterCancel.body.code).toBe("APPOINTMENT_NOT_PAYABLE");

    // Hold expired while a payment was still open: the open payment is failed
    // and the slot is released.
    const second = await startBookingPayment(patientOne, { startTime: "10:00" });
    await Appointment.updateOne(
      { _id: second.appointmentId },
      { $set: { holdExpiresAt: new Date(Date.now() - 60_000) } }
    );
    const afterExpiry = await initPayment(patientOne, second.appointmentId);
    expect(afterExpiry.status).toBe(409);
    expect(afterExpiry.body.code).toBe("APPOINTMENT_NOT_PAYABLE");
    expect(afterExpiry.body.message).toMatch(/expired/i);

    const appointment = await getAppointment(second.appointmentId);
    expect(appointment.status).toBe("cancelled");
    expect(appointment.cancellationReason).toBe("hold_expired");
    await expectSlotStatus(second.slotId, "available");
    const payment = await getPayment(second.init.paymentId);
    expect(payment.status).toBe("failed");
    expect(payment.failureReason).toMatch(/hold expired/i);

    // Paid appointments cannot be paid again.
    const third = await startBookingPayment(patientOne, { startTime: "11:00" });
    mockValidation(third.init);
    const paid = await postSuccess({
      tran_id: third.init.tranId,
      val_id: "VAL-123456",
    });
    expect(paid.status).toBe(303);
    const alreadyPaid = await initPayment(patientOne, third.appointmentId);
    expect(alreadyPaid.status).toBe(409);
    expect(alreadyPaid.body.code).toBe("APPOINTMENT_ALREADY_PAID");
  });

  it("returns 502 and marks the payment failed when the gateway cannot start a session", async () => {
    const { appointmentId, slotId } = await bookAt(patientOne, "09:00");
    vi.mocked(sslcommerzGateway.initiate).mockRejectedValueOnce(
      new AppError(502, "Could not reach the payment gateway.", "PAYMENT_GATEWAY_ERROR")
    );

    const res = await initPayment(patientOne, appointmentId);
    expect(res.status).toBe(502);
    expect(res.body.code).toBe("PAYMENT_GATEWAY_ERROR");

    const failed = await Payment.findOne({ appointment: appointmentId });
    expect(failed?.status).toBe("failed");
    expect(failed?.failureReason).toMatch(/gateway/i);
    // The reservation is still held so the patient can try again.
    expect((await getAppointment(appointmentId)).status).toBe("pending");
    expect((await Slot.findById(slotId))?.status).toBe("held");

    const retry = await startPayment(patientOne, appointmentId);
    expect(retry.paymentId).not.toBe(failed?._id.toString());
    expect(await Payment.countDocuments({ appointment: appointmentId })).toBe(2);
  });
});

describe("Gateway success confirmation", () => {
  it("confirms the appointment and books the slot only after validation succeeds", async () => {
    const { slotId, appointmentId, init } = await startBookingPayment(patientOne);
    mockValidation(init, { valId: "VAL-LIVE-1" });

    const res = await postSuccess({ tran_id: init.tranId, val_id: "VAL-LIVE-1" });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(
      `${CLIENT_URL}/payment/result?paymentId=${init.paymentId}`
    );
    expect(sslcommerzGateway.validate).toHaveBeenCalledWith("VAL-LIVE-1");

    const payment = await getPayment(init.paymentId);
    expectPaidState(payment, await getAppointment(appointmentId));
    expect(payment.receiptNumber).toBe(
      `CSR-${init.paymentId.slice(-10).toUpperCase()}`
    );
    expect(payment.valId).toBe("VAL-LIVE-1");
    expect(payment.bankTranId).toBe("BANK-998877");
    expect(payment.paymentMethod).toBe("VISA-Dutch Bangla");
    expect(payment.gatewayStatus).toBe("VALID");
    expect(payment.failureReason).toBeNull();

    const slot = await Slot.findById(slotId);
    expect(slot?.status).toBe("booked");
    expect(slot?.heldBy?.toString()).toBe(patientOne.user.id);
    expect(slot?.lockToken).toBeNull();
    expect(slot?.lockExpiresAt).toBeNull();

    // The confirmed appointment is visible to the patient through the API.
    const appointmentRes = await request(app)
      .get(`/api/appointments/${appointmentId}`)
      .set(authHeaders(patientOne));
    expect(appointmentRes.status).toBe(200);
    expect(appointmentRes.body.data.status).toBe("confirmed");
    expect(appointmentRes.body.data.paymentStatus).toBe("paid");
  });

  it("is idempotent across duplicate success callbacks and IPN", async () => {
    const { slotId, appointmentId, init } = await startBookingPayment(patientOne);
    mockValidation(init);

    const first = await postSuccess({ tran_id: init.tranId, val_id: "VAL-123456" });
    expect(first.status).toBe(303);
    const receiptNumber = (await getPayment(init.paymentId)).receiptNumber;

    const duplicate = await postSuccess({ tran_id: init.tranId, val_id: "VAL-123456" });
    expect(duplicate.status).toBe(303);
    expect(duplicate.headers.location).toBe(first.headers.location);

    const viaQuery = await request(app).get(
      `/api/payments/sslcommerz/success?tran_id=${init.tranId}&val_id=VAL-123456`
    );
    expect(viaQuery.status).toBe(303);

    const ipn = await postIpn({
      tran_id: init.tranId,
      val_id: "VAL-123456",
      status: "VALID",
    });
    expect(ipn.status).toBe(200);
    expect(ipn.text).toBe("IPN processed");

    // Validation is only needed once; later callbacks short-circuit on "paid".
    expect(sslcommerzGateway.validate).toHaveBeenCalledTimes(1);
    expect(await Payment.countDocuments({ status: "paid" })).toBe(1);

    const payment = await getPayment(init.paymentId);
    expectPaidState(payment, await getAppointment(appointmentId));
    expect(payment.receiptNumber).toBe(receiptNumber);
    await expectSlotStatus(slotId, "booked");
  });

  it("fails the payment and releases the slot when the gateway reports an invalid status", async () => {
    const { slotId, appointmentId, init } = await startBookingPayment(patientOne);
    mockValidation(init, {
      status: "INVALID_TRANSACTION",
      valId: "VAL-BAD",
      bankTranId: null,
    });

    const res = await postSuccess({ tran_id: init.tranId, val_id: "VAL-BAD" });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(
      `${CLIENT_URL}/payment/result?paymentId=${init.paymentId}`
    );

    const payment = await getPayment(init.paymentId);
    expect(payment.status).toBe("failed");
    expect(payment.failureReason).toContain("INVALID_TRANSACTION");
    expect(payment.receiptNumber).toBeUndefined();
    expect(payment.validatedAt).toBeNull();

    const appointment = await getAppointment(appointmentId);
    expect(appointment.status).toBe("cancelled");
    expect(appointment.cancellationReason).toBe("payment_failed");
    expect(appointment.holdExpiresAt).toBeNull();
    await expectSlotStatus(slotId, "available");
  });

  it("rejects validation mismatches for amount, transaction, currency and reference", async () => {
    const otherId = "64b7f1a2c3d4e5f6a7b8c9d0";
    const cases: {
      startTime: string;
      overrides: Partial<ValidatedGatewayPayment>;
      reason: RegExp;
    }[] = [
      {
        startTime: "09:00",
        overrides: { amount: 801 },
        reason: /amount/i,
      },
      {
        startTime: "10:00",
        overrides: { tranId: "CS-OTHER-0000000000000000" },
        reason: /transaction/i,
      },
      {
        startTime: "11:00",
        overrides: { currency: "USD" },
        reason: /currency/i,
      },
      {
        startTime: "12:00",
        overrides: { valueA: otherId },
        reason: /reference/i,
      },
    ];

    for (const testCase of cases) {
      const { slotId, appointmentId, init } = await startBookingPayment(patientOne, {
        startTime: testCase.startTime,
      });
      mockValidation(init, testCase.overrides);

      const res = await postSuccess({ tran_id: init.tranId, val_id: "VAL-123456" });
      expect(res.status).toBe(303);
      expect(res.headers.location).toContain(`paymentId=${init.paymentId}`);

      const payment = await getPayment(init.paymentId);
      expect(payment.status).toBe("failed");
      expect(payment.failureReason).toMatch(testCase.reason);
      expect(payment.receiptNumber).toBeUndefined();

      const appointment = await getAppointment(appointmentId);
      expect(appointment.status).toBe("cancelled");
      expect(appointment.cancellationReason).toBe("payment_failed");
      await expectSlotStatus(slotId, "available");
    }
  });

  it("keeps the payment pending when validation is unreachable, then confirms on retry", async () => {
    const { slotId, appointmentId, init } = await startBookingPayment(patientOne);
    vi.mocked(sslcommerzGateway.validate).mockRejectedValueOnce(
      new AppError(
        502,
        "We could not verify this payment with the gateway right now.",
        "PAYMENT_VALIDATION_UNAVAILABLE"
      )
    );

    const res = await postSuccess({ tran_id: init.tranId, val_id: "VAL-123456" });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(
      `${CLIENT_URL}/payment/result?paymentId=${init.paymentId}`
    );

    // Nothing is confirmed or released yet.
    expect((await getPayment(init.paymentId)).status).toBe("pending");
    expect((await getAppointment(appointmentId)).status).toBe("pending");
    expect((await Slot.findById(slotId))?.status).toBe("held");

    // The IPN asks the gateway to retry while validation is unavailable.
    const ipnUnavailable = await postIpn({
      tran_id: init.tranId,
      val_id: "VAL-123456",
      status: "VALID",
    });
    expect(ipnUnavailable.status).toBe(502);

    // Gateway validation recovers and the IPN retry confirms the payment.
    mockValidation(init);
    const ipnRetry = await postIpn({
      tran_id: init.tranId,
      val_id: "VAL-123456",
      status: "VALID",
    });
    expect(ipnRetry.status).toBe(200);

    expectPaidState(await getPayment(init.paymentId), await getAppointment(appointmentId));
    await expectSlotStatus(slotId, "booked");
  });

  it("fails the payment when a success callback arrives without a validation id", async () => {
    const { slotId, appointmentId, init } = await startBookingPayment(patientOne);

    const res = await postSuccess({ tran_id: init.tranId });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(
      `${CLIENT_URL}/payment/result?paymentId=${init.paymentId}`
    );

    expect(sslcommerzGateway.validate).not.toHaveBeenCalled();
    const payment = await getPayment(init.paymentId);
    expect(payment.status).toBe("failed");
    expect(payment.failureReason).toMatch(/validation id/i);
    expect((await getAppointment(appointmentId)).status).toBe("cancelled");
    await expectSlotStatus(slotId, "available");
  });

  it("does not confirm or overwrite an appointment that is no longer payable", async () => {
    const { slotId, appointmentId, init } = await startBookingPayment(patientOne);
    const cancelled = await request(app)
      .post(`/api/appointments/${appointmentId}/cancel`)
      .set(authHeaders(patientOne))
      .send({});
    expect(cancelled.status).toBe(200);
    mockValidation(init);

    const res = await postSuccess({ tran_id: init.tranId, val_id: "VAL-123456" });
    expect(res.status).toBe(303);

    const payment = await getPayment(init.paymentId);
    expect(payment.status).toBe("failed");
    expect(payment.failureReason).toMatch(/cancelled/i);
    expect(payment.receiptNumber).toBeUndefined();

    const appointment = await getAppointment(appointmentId);
    expect(appointment.status).toBe("cancelled");
    expect(appointment.cancellationReason).toBe("user_cancelled");
    await expectSlotStatus(slotId, "available");
  });

  it("supersedes other pending payments for the same appointment after one succeeds", async () => {
    const { appointmentId, init } = await startBookingPayment(patientOne);
    const appointment = await getAppointment(appointmentId);
    const extra = await Payment.create({
      appointment: appointment._id,
      patient: appointment.patient,
      doctor: appointment.doctor,
      amount: appointment.fee,
      currency: "BDT",
      provider: "sslcommerz",
      tranId: "CS-EXTRA-0000000000000000",
      status: "pending",
    });
    mockValidation(init);

    const res = await postSuccess({ tran_id: init.tranId, val_id: "VAL-123456" });
    expect(res.status).toBe(303);

    expectPaidState(await getPayment(init.paymentId), await getAppointment(appointmentId));
    const superseded = await getPayment(extra._id.toString());
    expect(superseded.status).toBe("failed");
    expect(superseded.failureReason).toMatch(/superseded/i);
  });
});

describe("Fail, cancel and IPN settlement", () => {
  it("handles the fail callback by failing the payment, cancelling the appointment and releasing the slot", async () => {
    const { slotId, appointmentId, init } = await startBookingPayment(patientOne);

    const res = await postFail({ tran_id: init.tranId, status: "FAILED" });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(
      `${CLIENT_URL}/payment/result?paymentId=${init.paymentId}`
    );

    const payment = await getPayment(init.paymentId);
    expect(payment.status).toBe("failed");
    expect(payment.failureReason).toMatch(/gateway/i);
    expect(payment.receiptNumber).toBeUndefined();

    const appointment = await getAppointment(appointmentId);
    expect(appointment.status).toBe("cancelled");
    expect(appointment.cancellationReason).toBe("payment_failed");
    expect(appointment.cancelledAt).toBeInstanceOf(Date);
    expect(appointment.holdExpiresAt).toBeNull();
    await expectSlotStatus(slotId, "available");
    expect(sslcommerzGateway.validate).not.toHaveBeenCalled();

    // Repeating the callback is harmless and keeps the same final state.
    const again = await postFail({ tran_id: init.tranId, status: "FAILED" });
    expect(again.status).toBe(303);
    expect((await getPayment(init.paymentId)).status).toBe("failed");
    expect((await getAppointment(appointmentId)).cancellationReason).toBe(
      "payment_failed"
    );
  });

  it("handles the cancel callback with reason payment_cancelled", async () => {
    const { slotId, appointmentId, init } = await startBookingPayment(patientOne);

    const res = await postCancel({ tran_id: init.tranId, status: "CANCELLED" });
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe(
      `${CLIENT_URL}/payment/result?paymentId=${init.paymentId}`
    );

    const payment = await getPayment(init.paymentId);
    expect(payment.status).toBe("cancelled");
    expect(payment.failureReason).toMatch(/cancelled/i);

    const appointment = await getAppointment(appointmentId);
    expect(appointment.status).toBe("cancelled");
    expect(appointment.cancellationReason).toBe("payment_cancelled");
    await expectSlotStatus(slotId, "available");
  });

  it("processes IPN failure and cancellation notifications", async () => {
    // 1. IPN failure without val_id.
    const first = await startBookingPayment(patientOne, { startTime: "09:00" });
    const failedIpn = await postIpn({ tran_id: first.init.tranId, status: "FAILED" });
    expect(failedIpn.status).toBe(200);
    expect(failedIpn.text).toBe("IPN processed");
    expect((await getPayment(first.init.paymentId)).status).toBe("failed");
    expect((await getAppointment(first.appointmentId)).cancellationReason).toBe(
      "payment_failed"
    );
    await expectSlotStatus(first.slotId, "available");

    // 2. IPN cancellation without val_id.
    const second = await startBookingPayment(patientOne, { startTime: "10:00" });
    const cancelledIpn = await postIpn({
      tran_id: second.init.tranId,
      status: "CANCELLED",
    });
    expect(cancelledIpn.status).toBe(200);
    expect((await getPayment(second.init.paymentId)).status).toBe("cancelled");
    expect((await getAppointment(second.appointmentId)).cancellationReason).toBe(
      "payment_cancelled"
    );
    await expectSlotStatus(second.slotId, "available");

    // 3. IPN with val_id is settled according to the validation API status.
    const third = await startBookingPayment(patientOne, { startTime: "11:00" });
    mockValidation(third.init, { status: "CANCELLED" });
    const validatedIpn = await postIpn({
      tran_id: third.init.tranId,
      val_id: "VAL-CANCELLED",
      status: "VALID",
    });
    expect(validatedIpn.status).toBe(200);
    expect(sslcommerzGateway.validate).toHaveBeenCalledWith("VAL-CANCELLED");
    expect((await getPayment(third.init.paymentId)).status).toBe("cancelled");
    expect((await getAppointment(third.appointmentId)).cancellationReason).toBe(
      "payment_cancelled"
    );
    await expectSlotStatus(third.slotId, "available");
  });

  it("redirects unknown transactions to the error result page and rejects them via IPN", async () => {
    const unknownTran = "CS-UNKNOWN-0000000000000000";
    const success = await postSuccess({ tran_id: unknownTran, val_id: "VAL-1" });
    expect(success.status).toBe(303);
    expect(success.headers.location).toBe(
      `${CLIENT_URL}/payment/result?error=invalid_callback`
    );

    const fail = await postFail({ tran_id: unknownTran, status: "FAILED" });
    expect(fail.status).toBe(303);
    expect(fail.headers.location).toBe(
      `${CLIENT_URL}/payment/result?error=invalid_callback`
    );

    const cancel = await postCancel({ tran_id: unknownTran, status: "CANCELLED" });
    expect(cancel.status).toBe(303);
    expect(cancel.headers.location).toBe(
      `${CLIENT_URL}/payment/result?error=invalid_callback`
    );

    const missingTran = await postSuccess({ val_id: "VAL-1" });
    expect(missingTran.status).toBe(303);
    expect(missingTran.headers.location).toContain("error=invalid_callback");

    const ipn = await postIpn({ tran_id: unknownTran, status: "FAILED" });
    expect(ipn.status).toBe(404);

    const invalidIpn = await postIpn({ status: "FAILED" });
    expect(invalidIpn.status).toBe(400);
  });

  it("never downgrades or cancels a payment that is already paid", async () => {
    const { slotId, appointmentId, init } = await startBookingPayment(patientOne);
    mockValidation(init);
    const paid = await postSuccess({ tran_id: init.tranId, val_id: "VAL-123456" });
    expect(paid.status).toBe(303);
    const receiptNumber = (await getPayment(init.paymentId)).receiptNumber;

    const lateFail = await postFail({ tran_id: init.tranId, status: "FAILED" });
    expect(lateFail.status).toBe(303);
    const lateCancel = await postCancel({ tran_id: init.tranId, status: "CANCELLED" });
    expect(lateCancel.status).toBe(303);
    const lateIpnFail = await postIpn({ tran_id: init.tranId, status: "FAILED" });
    expect(lateIpnFail.status).toBe(200);
    const lateIpnCancel = await postIpn({ tran_id: init.tranId, status: "CANCELLED" });
    expect(lateIpnCancel.status).toBe(200);

    const payment = await getPayment(init.paymentId);
    expectPaidState(payment, await getAppointment(appointmentId));
    expect(payment.receiptNumber).toBe(receiptNumber);
    await expectSlotStatus(slotId, "booked");
    expect(sslcommerzGateway.validate).toHaveBeenCalledTimes(1);
  });

  it("keeps failed appointments as history and lets the patient rebook and pay for the slot", async () => {
    const { slotId, appointmentId: failedAppointmentId, init } =
      await startBookingPayment(patientOne);
    const failed = await postFail({ tran_id: init.tranId, status: "FAILED" });
    expect(failed.status).toBe(303);

    // The slot is free again, so the patient books a new appointment on it.
    const rebookedId = await book(patientOne, slotId, SECRET_SYMPTOMS);
    expect(rebookedId).not.toBe(failedAppointmentId);

    const secondInit = await startPayment(patientOne, rebookedId);
    mockValidation(secondInit);
    const paid = await postSuccess({
      tran_id: secondInit.tranId,
      val_id: "VAL-123456",
    });
    expect(paid.status).toBe(303);

    expectPaidState(await getPayment(secondInit.paymentId), await getAppointment(rebookedId));
    await expectSlotStatus(slotId, "booked");

    // The failed appointment is still kept as cancelled history.
    const failedAppointment = await getAppointment(failedAppointmentId);
    expect(failedAppointment.status).toBe("cancelled");
    expect(failedAppointment.cancellationReason).toBe("payment_failed");
    expect((await getPayment(init.paymentId)).status).toBe("failed");
    expect((await getPayment(secondInit.paymentId)).status).toBe("paid");
  });
});

describe("Payment history and details", () => {
  it("lists only the patient's own payments, newest first, with status filter and pagination", async () => {
    // Patient one: paid, failed and pending payments. Patient two: one failed.
    const paidBooking = await startBookingPayment(patientOne, {
      startTime: "09:00",
      symptoms: SECRET_SYMPTOMS,
    });
    mockValidation(paidBooking.init);
    await postSuccess({ tran_id: paidBooking.init.tranId, val_id: "VAL-123456" });

    const failedBooking = await startBookingPayment(patientOne, {
      startTime: "10:00",
      symptoms: SECRET_SYMPTOMS,
    });
    await postFail({ tran_id: failedBooking.init.tranId, status: "FAILED" });

    const pendingBooking = await startBookingPayment(patientOne, {
      startTime: "11:00",
      symptoms: SECRET_SYMPTOMS,
    });

    const otherBooking = await startBookingPayment(patientTwo, { startTime: "12:00" });
    await postFail({ tran_id: otherBooking.init.tranId, status: "FAILED" });

    const all = await request(app).get("/api/payments").set(authHeaders(patientOne));
    expect(all.status).toBe(200);
    expect(all.body.meta).toMatchObject({ page: 1, limit: 20, total: 3, totalPages: 1 });
    const ids = (all.body.data as PublicPayment[]).map((item) => item.id);
    expect(ids).toEqual([
      pendingBooking.init.paymentId,
      failedBooking.init.paymentId,
      paidBooking.init.paymentId,
    ]);

    // No clinical data or internal gateway fields leak into the list.
    const serialized = JSON.stringify(all.body);
    expect(serialized).not.toContain(SECRET_SYMPTOMS);
    for (const item of all.body.data as PublicPayment[]) {
      expect(item).not.toHaveProperty("symptoms");
      expect(item).not.toHaveProperty("patient");
      expect(item).not.toHaveProperty("gatewayPageUrl");
      expect(item).not.toHaveProperty("gatewaySessionId");
      expect(item.appointment.doctor.name).toBe("Dr. Ayesha Rahman");
      expect(item.appointment.doctor.licenseNumber).toBe("BMDC-20001");
    }
    expect(serialized).not.toContain(otherBooking.init.paymentId);

    const paid = await request(app)
      .get("/api/payments?status=paid")
      .set(authHeaders(patientOne));
    expect(paid.status).toBe(200);
    expect(paid.body.data).toHaveLength(1);
    expect(paid.body.data[0].id).toBe(paidBooking.init.paymentId);
    expect(paid.body.data[0].receiptNumber).toMatch(/^CSR-/);
    expect(paid.body.data[0].paidAt).toEqual(expect.any(String));

    const failed = await request(app)
      .get("/api/payments?status=failed")
      .set(authHeaders(patientOne));
    expect(failed.status).toBe(200);
    expect(failed.body.data).toHaveLength(1);
    expect(failed.body.data[0].id).toBe(failedBooking.init.paymentId);

    const pageOne = await request(app)
      .get("/api/payments?page=1&limit=2")
      .set(authHeaders(patientOne));
    expect(pageOne.status).toBe(200);
    expect(pageOne.body.data).toHaveLength(2);
    expect(pageOne.body.meta).toMatchObject({
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
      hasNextPage: true,
      hasPrevPage: false,
    });

    const pageTwo = await request(app)
      .get("/api/payments?page=2&limit=2")
      .set(authHeaders(patientOne));
    expect(pageTwo.status).toBe(200);
    expect(pageTwo.body.data).toHaveLength(1);
    expect(pageTwo.body.data[0].id).toBe(paidBooking.init.paymentId);
    expect(pageTwo.body.meta).toMatchObject({
      page: 2,
      hasNextPage: false,
      hasPrevPage: true,
    });

    const badStatus = await request(app)
      .get("/api/payments?status=refunded")
      .set(authHeaders(patientOne));
    expect(badStatus.status).toBe(400);
    expect(badStatus.body.code).toBe("VALIDATION_ERROR");
  });

  it("shows a payment only to its owner, and logs audited admin oversight views", async () => {
    const { appointmentId, init } = await startBookingPayment(patientOne, {
      symptoms: SECRET_SYMPTOMS,
    });

    const own = await request(app)
      .get(`/api/payments/${init.paymentId}`)
      .set(authHeaders(patientOne));
    expect(own.status).toBe(200);
    expect(own.body.data.id).toBe(init.paymentId);
    expect(own.body.data.status).toBe("pending");
    expect(own.body.data.appointment.id).toBe(appointmentId);
    expect(own.body.data.appointment.doctor.name).toBe("Dr. Ayesha Rahman");
    expect(own.body.data.appointment.doctor.department.name).toBe("Cardiology");
    expect(own.body.data).not.toHaveProperty("patient");
    expect(JSON.stringify(own.body)).not.toContain(SECRET_SYMPTOMS);
    expect(await AuditLog.countDocuments()).toBe(0);

    const otherPatient = await request(app)
      .get(`/api/payments/${init.paymentId}`)
      .set(authHeaders(patientTwo));
    expect(otherPatient.status).toBe(404);
    expect(otherPatient.body.code).toBe("PAYMENT_NOT_FOUND");

    const admin = await createAdminSession(app);
    const adminView = await request(app)
      .get(`/api/payments/${init.paymentId}`)
      .set(authHeaders(admin));
    expect(adminView.status).toBe(200);
    expect(adminView.body.data.id).toBe(init.paymentId);
    expect(adminView.body.data.patient).toEqual({
      id: patientOne.user.id,
      name: "Rafiq Ahmed",
      email: "patient.one@example.com",
    });
    // Even admin oversight views never include clinical details.
    expect(adminView.body.data).not.toHaveProperty("symptoms");
    expect(JSON.stringify(adminView.body)).not.toContain(SECRET_SYMPTOMS);

    const logs = await AuditLog.find({ action: "payment.viewed" });
    expect(logs).toHaveLength(1);
    const adminId = (await request(app).get("/api/auth/me").set(authHeaders(admin)))
      .body.data.user.id as string;
    expect(logs[0]?.actor.toString()).toBe(adminId);
    expect(logs[0]?.actorRole).toBe("admin");
    expect(logs[0]?.entityType).toBe("payment");
    expect(logs[0]?.entityId.toString()).toBe(init.paymentId);
    expect(logs[0]?.metadata).toMatchObject({
      tranId: init.tranId,
      status: "pending",
      receiptNumber: null,
    });

    // Patient views are not audited as oversight actions.
    await request(app)
      .get(`/api/payments/${init.paymentId}`)
      .set(authHeaders(patientOne));
    expect(await AuditLog.countDocuments()).toBe(1);

    const missing = await request(app)
      .get("/api/payments/64b7f1a2c3d4e5f6a7b8c9d0")
      .set(authHeaders(admin));
    expect(missing.status).toBe(404);
    expect(await AuditLog.countDocuments()).toBe(1);
  });

  it("fails open payments when an unpaid hold expires", async () => {
    const { slotId, appointmentId, init } = await startBookingPayment(patientOne);
    await Appointment.updateOne(
      { _id: appointmentId },
      { $set: { holdExpiresAt: new Date(Date.now() - 60_000) } }
    );

    const expired = await expireStaleAppointments();
    expect(expired).toBe(1);

    const appointment = await getAppointment(appointmentId);
    expect(appointment.status).toBe("cancelled");
    expect(appointment.cancellationReason).toBe("hold_expired");
    await expectSlotStatus(slotId, "available");

    const payment = await getPayment(init.paymentId);
    expect(payment.status).toBe("failed");
    expect(payment.failureReason).toMatch(/hold expired/i);

    // A late success callback cannot revive the expired payment.
    mockValidation(init);
    const late = await postSuccess({ tran_id: init.tranId, val_id: "VAL-123456" });
    expect(late.status).toBe(303);
    expect(sslcommerzGateway.validate).not.toHaveBeenCalled();
    expect((await getPayment(init.paymentId)).status).toBe("failed");
    expect((await getAppointment(appointmentId)).status).toBe("cancelled");
  });
});

describe("PDF receipts", () => {
  it("returns a downloadable PDF receipt to the patient for their own paid payment", async () => {
    const { slotId, appointmentId, init } = await startBookingPayment(patientOne, {
      symptoms: SECRET_SYMPTOMS,
    });
    mockValidation(init, {
      valId: "VAL-RECEIPT-1",
      bankTranId: "BANK-RECEIPT-1",
      paymentMethod: "VISA-Dutch Bangla",
    });
    await postSuccess({ tran_id: init.tranId, val_id: "VAL-RECEIPT-1" });
    const payment = await getPayment(init.paymentId);

    const res = await downloadReceipt(patientOne, init.paymentId);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^application\/pdf/);
    expect(res.headers["content-disposition"]).toBe(
      `attachment; filename="caresync-receipt-${payment.receiptNumber}.pdf"`
    );
    expect(Number(res.headers["content-length"])).toBeGreaterThan(1000);

    const pdf = res.body as Buffer;
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdf.subarray(-32).toString("ascii")).toContain("%%EOF");

    // The receipt's text content covers the required details and stays
    // non-clinical: no symptoms, notes or prescriptions.
    const publicPayment = (await request(app)
      .get(`/api/payments/${init.paymentId}`)
      .set(authHeaders(patientOne))).body.data as PublicPayment;
    expect(publicPayment.appointment.id).toBe(appointmentId);
    const sections = buildReceiptSections({
      payment: publicPayment,
      patient: { name: "Rafiq Ahmed", email: "patient.one@example.com" },
    });
    const text = sections
      .flatMap((section) => [section.title, ...section.lines.map((line) => `${line.label}: ${line.value}`)])
      .join("\n");

    expect(text).toContain("Payment confirmation");
    expect(text).toContain("Payment status: PAID");
    expect(text).toContain(`Transaction ID: ${init.tranId}`);
    expect(text).toContain("Validation ID: VAL-RECEIPT-1");
    expect(text).toContain("Bank transaction ID: BANK-RECEIPT-1");
    expect(text).toContain("Payment method: VISA-Dutch Bangla");
    expect(text).toContain("Patient: Rafiq Ahmed");
    expect(text).toContain("Email: patient.one@example.com");
    expect(text).toContain("Doctor: Dr. Ayesha Rahman");
    expect(text).toContain("Specialization: Cardiology (Cardiology)");
    expect(text).toContain("BMDC registration no.: BMDC-20001");
    expect(text).toContain("Clinic: CareSync Test Clinic");
    expect(text).toContain(`Booking reference: ${appointmentId}`);
    expect(text).toContain("Consultation fee: BDT 800.00");
    expect(text).toContain("Processing fee: BDT 0.00");
    expect(text).toContain("Total paid: BDT 800.00");
    expect(text).not.toContain(SECRET_SYMPTOMS);
    expect(text.toLowerCase()).not.toContain("symptom");
    expect(text.toLowerCase()).not.toContain("prescription");
    expect(text).not.toContain(slotId);
    // Every section title and line is printable ASCII for the PDF fonts.
    for (const section of sections) {
      expect(section.title).toMatch(/^[\x20-\x7E]+$/);
      for (const line of section.lines) {
        expect(`${line.label}: ${line.value}`).toMatch(/^[\x20-\x7E]+$/);
      }
    }
  });

  it("only issues receipts for paid payments and hides them from other patients", async () => {
    const { init: pendingInit } = await startBookingPayment(patientOne, {
      startTime: "09:00",
    });

    const pendingReceipt = await downloadReceipt(patientOne, pendingInit.paymentId);
    expect(pendingReceipt.status).toBe(409);
    // 409 responses are JSON even though the request asked for a binary body.
    expect(JSON.parse((pendingReceipt.body as Buffer).toString("utf8")).code).toBe(
      "RECEIPT_NOT_AVAILABLE"
    );

    const { init: failedInit } = await startBookingPayment(patientOne, {
      startTime: "10:00",
    });
    await postFail({ tran_id: failedInit.tranId, status: "FAILED" });
    const failedReceipt = await downloadReceipt(patientOne, failedInit.paymentId);
    expect(failedReceipt.status).toBe(409);

    const { init: paidInit } = await startBookingPayment(patientOne, {
      startTime: "11:00",
    });
    mockValidation(paidInit);
    await postSuccess({ tran_id: paidInit.tranId, val_id: "VAL-123456" });

    const otherPatient = await downloadReceipt(patientTwo, paidInit.paymentId);
    expect(otherPatient.status).toBe(404);

    const unknown = await downloadReceipt(
      patientOne,
      "64b7f1a2c3d4e5f6a7b8c9d0"
    );
    expect(unknown.status).toBe(404);

    const guest = await downloadReceipt(null, paidInit.paymentId);
    expect(guest.status).toBe(401);

    const operator = await downloadReceipt(doctor.session, paidInit.paymentId);
    expect(operator.status).toBe(403);
  });

  it("lets an admin download any paid receipt and records the access in the audit log", async () => {
    const { appointmentId, init } = await startBookingPayment(patientOne);
    const admin = await createAdminSession(app);

    // A pending payment has no receipt yet, and the denied attempt is not logged.
    const pendingReceipt = await downloadReceipt(admin, init.paymentId);
    expect(pendingReceipt.status).toBe(409);
    expect(await AuditLog.countDocuments()).toBe(0);

    mockValidation(init);
    await postSuccess({ tran_id: init.tranId, val_id: "VAL-123456" });
    const payment = await getPayment(init.paymentId);

    const res = await downloadReceipt(admin, init.paymentId);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^application\/pdf/);
    expect(res.headers["content-disposition"]).toContain(
      `caresync-receipt-${payment.receiptNumber}.pdf`
    );
    expect((res.body as Buffer).subarray(0, 5).toString("ascii")).toBe("%PDF-");

    const logs = await AuditLog.find({ action: "payment.receipt.downloaded" });
    expect(logs).toHaveLength(1);
    expect(logs[0]?.actorRole).toBe("admin");
    expect(logs[0]?.entityType).toBe("payment");
    expect(logs[0]?.entityId.toString()).toBe(init.paymentId);
    expect(logs[0]?.metadata).toMatchObject({
      tranId: init.tranId,
      receiptNumber: payment.receiptNumber,
      appointmentId,
    });

    // Patient downloads are not recorded as oversight access.
    const own = await downloadReceipt(patientOne, init.paymentId);
    expect(own.status).toBe(200);
    expect(await AuditLog.countDocuments()).toBe(1);
  });

  it("formats receipt helpers and renders an ASCII PDF buffer", async () => {
    expect(formatReceiptAmount(1200)).toBe("BDT 1,200.00");
    expect(formatReceiptAmount(800)).toBe("BDT 800.00");
    expect(formatReceiptAmount(0)).toBe("BDT 0.00");
    // The taka sign and typographic punctuation cannot be drawn with the PDF
    // fonts, so they are converted to plain ASCII.
    expect(toAscii("৳1,200 – follow-up…")).toBe("1,200 - follow-up...");
    expect(toAscii("  Ayesha  \n Rahman ")).toBe("Ayesha Rahman");

    const { appointmentId, init } = await startBookingPayment(patientOne);
    mockValidation(init);
    await postSuccess({ tran_id: init.tranId, val_id: "VAL-123456" });
    const publicPayment = (await request(app)
      .get(`/api/payments/${init.paymentId}`)
      .set(authHeaders(patientOne))).body.data as PublicPayment;

    // Non-ASCII names (for example Bengali doctor names) are reduced to ASCII
    // so PDFKit's standard fonts never receive unsupported characters.
    const sections = buildReceiptSections({
      payment: {
        ...publicPayment,
        appointment: {
          ...publicPayment.appointment,
          doctor: { ...publicPayment.appointment.doctor, name: "ডা. আয়েশা রহমান" },
        },
      },
      patient: { name: "রফিক আহমেদ", email: "patient.one@example.com" },
    });
    const allText = sections
      .flatMap((section) => [section.title, ...section.lines.map((line) => `${line.label}: ${line.value}`)])
      .join("\n");
    expect(allText).toMatch(/^[\x20-\x7E\n]+$/);

    const pdf = await buildReceiptPdf({
      payment: publicPayment,
      patient: { name: "Rafiq Ahmed", email: "patient.one@example.com" },
    });
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(1000);
    expect(pdf.subarray(-32).toString("ascii")).toContain("%%EOF");
    expect(appointmentId).toBeTruthy();
  });
});
