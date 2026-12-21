import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "../src/config/env.js";
import { AppError } from "../src/lib/api-response.js";
import { sslcommerzGateway } from "../src/services/sslcommerz.service.js";

const originalStoreId = env.SSLCOMMERZ_STORE_ID;
const originalStorePassword = env.SSLCOMMERZ_STORE_PASSWORD;
const originalSandbox = env.SSLCOMMERZ_IS_SANDBOX;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function stubFetch() {
  const fetchMock = vi.fn(
    async (
      _input: string | URL | Request,
      _init?: RequestInit
    ): Promise<Response> => {
      throw new Error("fetch mock was not configured for this call");
    }
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function expectAppError(
  promise: Promise<unknown>,
  statusCode: number,
  code: string
): Promise<void> {
  await expect(promise).rejects.toSatisfy((error: unknown) => {
    return (
      error instanceof AppError &&
      error.statusCode === statusCode &&
      error.code === code
    );
  });
}

const initiateInput = {
  paymentId: "64b7f1a2c3d4e5f6a7b8c9d0",
  tranId: "CS-TEST-0123456789ABCDEF",
  amount: 800,
  customer: { name: "Rafiq Ahmed", email: "rafiq@example.com", phone: null },
  productName: "Consultation with Dr. Ayesha Rahman",
  productCategory: "Healthcare",
  callbackBaseUrl: "https://api.example.com/",
};

beforeEach(() => {
  env.SSLCOMMERZ_STORE_ID = "testbox";
  env.SSLCOMMERZ_STORE_PASSWORD = "testpass";
  env.SSLCOMMERZ_IS_SANDBOX = true;
});

afterEach(() => {
  env.SSLCOMMERZ_STORE_ID = originalStoreId;
  env.SSLCOMMERZ_STORE_PASSWORD = originalStorePassword;
  env.SSLCOMMERZ_IS_SANDBOX = originalSandbox;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("SSLCommerz gateway service", () => {
  it("reports configured only when both store credentials are present", () => {
    expect(sslcommerzGateway.isConfigured()).toBe(true);
    env.SSLCOMMERZ_STORE_PASSWORD = "";
    expect(sslcommerzGateway.isConfigured()).toBe(false);
    env.SSLCOMMERZ_STORE_ID = "";
    env.SSLCOMMERZ_STORE_PASSWORD = "testpass";
    expect(sslcommerzGateway.isConfigured()).toBe(false);
  });

  it("refuses to call the gateway when credentials are missing", async () => {
    env.SSLCOMMERZ_STORE_ID = "";
    const fetchMock = stubFetch();

    await expectAppError(
      sslcommerzGateway.initiate(initiateInput),
      503,
      "PAYMENT_GATEWAY_NOT_CONFIGURED"
    );
    await expectAppError(
      sslcommerzGateway.validate("VAL-1"),
      503,
      "PAYMENT_GATEWAY_NOT_CONFIGURED"
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("initiate posts the documented form fields to the sandbox and returns the hosted checkout URL", async () => {
    const fetchMock = stubFetch();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        status: "SUCCESS",
        failedreason: "",
        sessionkey: "session-key-1",
        GatewayPageURL: "https://sandbox.sslcommerz.com/gwprocess/v4/session-key-1",
      })
    );

    const result = await sslcommerzGateway.initiate(initiateInput);
    expect(result).toEqual({
      sessionId: "session-key-1",
      gatewayPageUrl: "https://sandbox.sslcommerz.com/gwprocess/v4/session-key-1",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://sandbox.sslcommerz.com/gwprocess/v4/api.php");
    expect(init?.method).toBe("POST");
    expect(init?.signal).toBeInstanceOf(AbortSignal);

    const body = new URLSearchParams(String(init?.body));
    expect(body.get("store_id")).toBe("testbox");
    expect(body.get("store_passwd")).toBe("testpass");
    expect(body.get("total_amount")).toBe("800.00");
    expect(body.get("currency")).toBe("BDT");
    expect(body.get("tran_id")).toBe(initiateInput.tranId);
    expect(body.get("success_url")).toBe(
      "https://api.example.com/api/payments/sslcommerz/success"
    );
    expect(body.get("fail_url")).toBe(
      "https://api.example.com/api/payments/sslcommerz/fail"
    );
    expect(body.get("cancel_url")).toBe(
      "https://api.example.com/api/payments/sslcommerz/cancel"
    );
    expect(body.get("ipn_url")).toBe(
      "https://api.example.com/api/payments/sslcommerz/ipn"
    );
    expect(body.get("cus_name")).toBe("Rafiq Ahmed");
    expect(body.get("cus_email")).toBe("rafiq@example.com");
    // A fallback phone number keeps the gateway's required field valid.
    expect(body.get("cus_phone")).toBe("01700000000");
    expect(body.get("product_name")).toBe("Consultation with Dr. Ayesha Rahman");
    expect(body.get("value_a")).toBe(initiateInput.paymentId);
  });

  it("initiate uses the live base URL when sandbox mode is off", async () => {
    env.SSLCOMMERZ_IS_SANDBOX = false;
    const fetchMock = stubFetch();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        status: "SUCCESS",
        sessionkey: "live-session",
        GatewayPageURL: "https://securepay.sslcommerz.com/gwprocess/v4/live-session",
      })
    );

    await sslcommerzGateway.initiate(initiateInput);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://securepay.sslcommerz.com/gwprocess/v4/api.php"
    );
  });

  it("initiate maps gateway failures and network errors to 502 PAYMENT_GATEWAY_ERROR", async () => {
    const fetchMock = stubFetch();

    // Gateway rejects the session request with a FAILED status.
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ status: "FAILED", failedreason: "Store not active" })
    );
    await expectAppError(
      sslcommerzGateway.initiate(initiateInput),
      502,
      "PAYMENT_GATEWAY_ERROR"
    );

    // Gateway returns success but without a checkout URL.
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ status: "SUCCESS", sessionkey: "abc" })
    );
    await expectAppError(
      sslcommerzGateway.initiate(initiateInput),
      502,
      "PAYMENT_GATEWAY_ERROR"
    );

    // HTTP error with a non-JSON body.
    fetchMock.mockResolvedValueOnce(new Response("Bad gateway", { status: 502 }));
    await expectAppError(
      sslcommerzGateway.initiate(initiateInput),
      502,
      "PAYMENT_GATEWAY_ERROR"
    );

    // Network failure / timeout.
    fetchMock.mockRejectedValueOnce(new Error("connect ETIMEDOUT"));
    await expectAppError(
      sslcommerzGateway.initiate(initiateInput),
      502,
      "PAYMENT_GATEWAY_ERROR"
    );
  });

  it("validate calls the validation API and normalises the response", async () => {
    const fetchMock = stubFetch();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        status: "VALID",
        tran_id: "CS-TEST-0123456789ABCDEF",
        val_id: "VAL-999",
        amount: "800.00",
        currency: "bdt",
        bank_tran_id: "BANK-777",
        card_type: "VISA-Dutch Bangla",
        value_a: initiateInput.paymentId,
      })
    );

    const result = await sslcommerzGateway.validate("VAL-999");
    expect(result).toEqual({
      status: "VALID",
      tranId: "CS-TEST-0123456789ABCDEF",
      valId: "VAL-999",
      bankTranId: "BANK-777",
      amount: 800,
      currency: "BDT",
      paymentMethod: "VISA-Dutch Bangla",
      valueA: initiateInput.paymentId,
    });

    const [url, init] = fetchMock.mock.calls[0]!;
    const parsed = new URL(String(url));
    expect(parsed.origin + parsed.pathname).toBe(
      "https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php"
    );
    expect(parsed.searchParams.get("val_id")).toBe("VAL-999");
    expect(parsed.searchParams.get("store_id")).toBe("testbox");
    expect(parsed.searchParams.get("store_passwd")).toBe("testpass");
    expect(parsed.searchParams.get("format")).toBe("json");
    expect(parsed.searchParams.get("v")).toBe("1");
    expect(init?.method).toBe("GET");
  });

  it("validate reports invalid transactions without throwing", async () => {
    const fetchMock = stubFetch();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ status: "INVALID_TRANSACTION", tran_id: "CS-X", val_id: "VAL-X" })
    );

    const result = await sslcommerzGateway.validate("VAL-X");
    expect(result.status).toBe("INVALID_TRANSACTION");
    expect(result.amount).toBeNaN();
    expect(result.valueA).toBeNull();
  });

  it("validate maps network errors, HTTP errors and unreadable bodies to 502 PAYMENT_VALIDATION_UNAVAILABLE", async () => {
    const fetchMock = stubFetch();

    fetchMock.mockRejectedValueOnce(new Error("socket hang up"));
    await expectAppError(
      sslcommerzGateway.validate("VAL-1"),
      502,
      "PAYMENT_VALIDATION_UNAVAILABLE"
    );

    fetchMock.mockResolvedValueOnce(new Response("upstream error", { status: 500 }));
    await expectAppError(
      sslcommerzGateway.validate("VAL-1"),
      502,
      "PAYMENT_VALIDATION_UNAVAILABLE"
    );

    fetchMock.mockResolvedValueOnce(jsonResponse({ tran_id: "CS-X" }));
    await expectAppError(
      sslcommerzGateway.validate("VAL-1"),
      502,
      "PAYMENT_VALIDATION_UNAVAILABLE"
    );
  });
});
