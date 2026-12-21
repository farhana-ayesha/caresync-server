import { env } from "../config/env.js";
import { AppError } from "../lib/api-response.js";

const SANDBOX_BASE_URL = "https://sandbox.sslcommerz.com";
const LIVE_BASE_URL = "https://securepay.sslcommerz.com";
const REQUEST_TIMEOUT_MS = 15_000;

export interface InitiateGatewayPaymentInput {
  paymentId: string;
  tranId: string;
  amount: number;
  customer: { name: string; email: string; phone?: string | null };
  productName: string;
  productCategory: string;
  /** Frontend/API base URL; callbacks are built as `${base}/api/payments/sslcommerz/...`. */
  callbackBaseUrl: string;
}

export interface InitiateGatewayPaymentResult {
  sessionId: string;
  gatewayPageUrl: string;
}

export interface ValidatedGatewayPayment {
  status: string;
  tranId: string;
  valId: string;
  bankTranId: string | null;
  amount: number;
  currency: string;
  paymentMethod: string | null;
  valueA: string | null;
}

function gatewayConfig() {
  const storeId = env.SSLCOMMERZ_STORE_ID.trim();
  const storePassword = env.SSLCOMMERZ_STORE_PASSWORD.trim();
  return {
    storeId,
    storePassword,
    configured: storeId.length > 0 && storePassword.length > 0,
    baseUrl: env.SSLCOMMERZ_IS_SANDBOX ? SANDBOX_BASE_URL : LIVE_BASE_URL,
  };
}

function parseJsonObject(value: unknown): Record<string, unknown> | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function asTrimmedString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

async function readJsonObject(response: Response): Promise<Record<string, unknown> | null> {
  try {
    return parseJsonObject(await response.json());
  } catch {
    return null;
  }
}

function notConfiguredError(): AppError {
  return new AppError(
    503,
    "Online payment is not available right now. Please try again later or contact support.",
    "PAYMENT_GATEWAY_NOT_CONFIGURED"
  );
}

/**
 * Thin server-side wrapper around the SSLCommerz hosted checkout API:
 *  - initiate: creates a payment session and returns its hosted page URL
 *  - validate: asks SSLCommerz whether a completed payment is genuine
 *
 * The credentials never leave the server. Tests replace the methods on the
 * exported `sslcommerzGateway` object with spies.
 */
export const sslcommerzGateway = {
  isConfigured(): boolean {
    return gatewayConfig().configured;
  },

  async initiate(input: InitiateGatewayPaymentInput): Promise<InitiateGatewayPaymentResult> {
    const config = gatewayConfig();
    if (!config.configured) throw notConfiguredError();

    const callbackBase = input.callbackBaseUrl.replace(/\/+$/, "");
    const form = new URLSearchParams({
      store_id: config.storeId,
      store_passwd: config.storePassword,
      total_amount: input.amount.toFixed(2),
      currency: "BDT",
      tran_id: input.tranId,
      success_url: `${callbackBase}/api/payments/sslcommerz/success`,
      fail_url: `${callbackBase}/api/payments/sslcommerz/fail`,
      cancel_url: `${callbackBase}/api/payments/sslcommerz/cancel`,
      ipn_url: `${callbackBase}/api/payments/sslcommerz/ipn`,
      product_name: input.productName,
      product_category: input.productCategory,
      product_profile: "general",
      cus_name: input.customer.name,
      cus_email: input.customer.email,
      cus_add1: "N/A",
      cus_city: "Dhaka",
      cus_state: "Dhaka",
      cus_postcode: "1000",
      cus_country: "Bangladesh",
      cus_phone: input.customer.phone?.trim() || "01700000000",
      shipping_method: "NO",
      value_a: input.paymentId,
    });

    let response: Response;
    try {
      response = await fetch(`${config.baseUrl}/gwprocess/v4/api.php`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: form.toString(),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new AppError(
        502,
        "Could not reach the payment gateway. Please try again shortly.",
        "PAYMENT_GATEWAY_ERROR"
      );
    }

    const data = await readJsonObject(response);
    if (!response.ok || !data) {
      throw new AppError(
        502,
        "Could not reach the payment gateway. Please try again shortly.",
        "PAYMENT_GATEWAY_ERROR"
      );
    }

    const status = asTrimmedString(data.status).toUpperCase();
    const gatewayPageUrl = asTrimmedString(data.GatewayPageURL);
    const sessionId = asTrimmedString(data.sessionkey);
    if (status !== "SUCCESS" || !gatewayPageUrl || !sessionId) {
      throw new AppError(
        502,
        "The payment gateway could not start a payment session. Please try again shortly.",
        "PAYMENT_GATEWAY_ERROR"
      );
    }

    return { sessionId, gatewayPageUrl };
  },

  async validate(valId: string): Promise<ValidatedGatewayPayment> {
    const config = gatewayConfig();
    if (!config.configured) throw notConfiguredError();

    const query = new URLSearchParams({
      val_id: valId,
      store_id: config.storeId,
      store_passwd: config.storePassword,
      format: "json",
      v: "1",
    });

    const unavailable = () =>
      new AppError(
        502,
        "We could not verify this payment with the gateway right now. Please try again shortly.",
        "PAYMENT_VALIDATION_UNAVAILABLE"
      );

    let response: Response;
    try {
      response = await fetch(
        `${config.baseUrl}/validator/api/validationserverAPI.php?${query.toString()}`,
        {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        }
      );
    } catch {
      throw unavailable();
    }

    const data = await readJsonObject(response);
    if (!response.ok || !data) throw unavailable();

    const status = asTrimmedString(data.status).toUpperCase();
    if (!status) throw unavailable();

    const rawAmount = data.amount;
    const amountText = asTrimmedString(rawAmount);
    const amount =
      typeof rawAmount === "number"
        ? rawAmount
        : amountText === ""
          ? Number.NaN
          : Number(amountText);

    return {
      status,
      tranId: asTrimmedString(data.tran_id),
      valId: asTrimmedString(data.val_id) || valId,
      bankTranId: asTrimmedString(data.bank_tran_id) || null,
      amount: Number.isFinite(amount) ? amount : Number.NaN,
      currency: asTrimmedString(data.currency).toUpperCase(),
      paymentMethod:
        asTrimmedString(data.card_type) || asTrimmedString(data.card_brand) || null,
      valueA: asTrimmedString(data.value_a) || null,
    };
  },
};
