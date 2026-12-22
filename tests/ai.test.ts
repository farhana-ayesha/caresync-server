import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { env } from "../src/config/env.js";
import { Doctor } from "../src/models/doctor.model.js";
import { User } from "../src/models/user.model.js";
import { AI_DISCLAIMER } from "../src/services/ai.service.js";
import type { AiAssistantResult, AiStatus } from "../src/types/ai.js";
import {
  createOperatorWithDoctor,
  seedCatalog,
} from "./helpers/booking.js";
import { setupTestDatabase } from "./helpers/test-db.js";

setupTestDatabase();

const app = createApp();

const originalKey = env.GEMINI_API_KEY;
const originalModel = env.GEMINI_MODEL;
const originalEnabled = env.AI_ENABLED;

beforeEach(async () => {
  await seedCatalog();
  env.GEMINI_API_KEY = "test-gemini-key";
  env.GEMINI_MODEL = "gemini-2.5-flash";
  env.AI_ENABLED = true;
});

afterEach(() => {
  vi.unstubAllGlobals();
  env.GEMINI_API_KEY = originalKey;
  env.GEMINI_MODEL = originalModel;
  env.AI_ENABLED = originalEnabled;
});

/** Stubs global fetch with a successful Gemini generateContent response. */
function stubGemini(payload: unknown) {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        candidates: [
          { content: { parts: [{ text: JSON.stringify(payload) }] } },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function postChat(body: unknown) {
  return request(app).post("/api/ai/chat").send(body as object);
}

function firstFetchCall(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls[0] as unknown as [string, RequestInit];
}

describe("AI Health Assistant", () => {
  it("reports whether the assistant is configured", async () => {
    const enabledRes = await request(app).get("/api/ai/status");
    expect(enabledRes.status).toBe(200);
    const enabled = enabledRes.body.data as AiStatus;
    expect(enabled.enabled).toBe(true);
    expect(enabled.disclaimer).toBe(AI_DISCLAIMER);

    env.GEMINI_API_KEY = "";
    const disabledRes = await request(app).get("/api/ai/status");
    expect((disabledRes.body.data as AiStatus).enabled).toBe(false);
  });

  it("returns 503 AI_NOT_CONFIGURED when no Gemini key is set or AI is disabled", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    env.GEMINI_API_KEY = "";
    let res = await postChat({
      messages: [{ role: "user", content: "I have a mild headache." }],
    });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("AI_NOT_CONFIGURED");

    env.GEMINI_API_KEY = "test-gemini-key";
    env.AI_ENABLED = false;
    res = await postChat({
      messages: [{ role: "user", content: "I have a mild headache." }],
    });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("AI_NOT_CONFIGURED");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("validates the conversation before calling Gemini", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const emptyRes = await postChat({ messages: [] });
    expect(emptyRes.status).toBe(400);
    expect(emptyRes.body.code).toBe("VALIDATION_ERROR");

    const wrongLastRes = await postChat({
      messages: [
        { role: "user", content: "I have a cough." },
        { role: "assistant", content: "How long has it lasted?" },
      ],
    });
    expect(wrongLastRes.status).toBe(400);
    expect(wrongLastRes.body.errors).toContainEqual({
      field: "messages",
      message: "The last message must be from the patient",
    });

    const tooLongRes = await postChat({
      messages: [{ role: "user", content: "a".repeat(2001) }],
    });
    expect(tooLongRes.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers a triage question and grounds departments and specialists in real data", async () => {
    const cardiologyApproved = await createOperatorWithDoctor(app, {
      email: "cardio@example.com",
      name: "Dr. Ayesha Rahman",
      departmentSlug: "cardiology",
      verificationStatus: "approved",
    });
    await createOperatorWithDoctor(app, {
      email: "cardio-pending@example.com",
      name: "Dr. Pending Review",
      departmentSlug: "cardiology",
      verificationStatus: "pending",
    });
    await createOperatorWithDoctor(app, {
      email: "neuro@example.com",
      name: "Dr. Neurology",
      departmentSlug: "neurology",
      verificationStatus: "approved",
    });
    const suspended = await createOperatorWithDoctor(app, {
      email: "suspended@example.com",
      name: "Dr. Suspended",
      departmentSlug: "cardiology",
      verificationStatus: "approved",
    });
    await User.updateOne(
      { _id: suspended.session.user.id },
      { $set: { isSuspended: true } }
    );
    await Doctor.updateOne(
      { _id: suspended.doctor._id },
      { $set: { ownerSuspended: true } }
    );

    const fetchMock = stubGemini({
      reply:
        "Chest tightness that spreads to your arm can be a warning sign of a heart problem.\n\n- Please seek urgent medical assessment today.\n- Avoid strenuous activity until a doctor reviews you.",
      urgency: "urgent",
      redFlags: [
        "Chest pain spreading to the arm or jaw",
        "Shortness of breath or sweating",
      ],
      departmentSlugs: ["cardiology", "not-a-real-department"],
    });

    const res = await postChat({
      messages: [
        { role: "user", content: "I have chest tightness when walking." },
      ],
    });
    expect(res.status).toBe(200);

    const data = res.body.data as AiAssistantResult;
    expect(data.reply).toContain("warning sign of a heart problem");
    expect(data.urgency).toBe("urgent");
    expect(data.redFlags).toEqual([
      "Chest pain spreading to the arm or jaw",
      "Shortness of breath or sweating",
    ]);
    expect(data.departments).toHaveLength(1);
    expect(data.departments[0]).toMatchObject({
      slug: "cardiology",
      name: "Cardiology",
      doctorCount: 1,
    });
    expect(data.departments[0]?.description).toContain("Heart and blood vessel");
    expect(data.specialists.map((doctor) => doctor.id)).toEqual([
      cardiologyApproved.doctor._id.toString(),
    ]);
    expect(data.specialists[0]?.name).toBe("Dr. Ayesha Rahman");
    expect(data.specialists[0]?.verifiedBadge).toBe(true);
    expect(data.disclaimer).toBe(AI_DISCLAIMER);
    expect(data.model).toBe("gemini-2.5-flash");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = firstFetchCall(fetchMock);
    expect(url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
    );
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe(
      "test-gemini-key"
    );

    const body = JSON.parse(String(init.body)) as {
      systemInstruction: { parts: Array<{ text: string }> };
      contents: Array<{ role: string; parts: Array<{ text: string }> }>;
      generationConfig: {
        responseMimeType: string;
        responseSchema: { required: string[] };
      };
    };
    expect(body.systemInstruction.parts[0]?.text).toContain(
      "- cardiology: Cardiology —"
    );
    expect(body.contents).toEqual([
      {
        role: "user",
        parts: [{ text: "I have chest tightness when walking." }],
      },
    ]);
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    expect(body.generationConfig.responseSchema.required).toEqual([
      "reply",
      "urgency",
      "redFlags",
      "departmentSlugs",
    ]);
  });

  it("maps prior turns to Gemini roles and returns no suggestions when none fit", async () => {
    const fetchMock = stubGemini({
      reply:
        "A scratchy throat without fever often settles with rest and fluids. See a doctor if it lasts more than a week.",
      urgency: "general",
      redFlags: [],
      departmentSlugs: [],
    });

    const res = await postChat({
      messages: [
        { role: "user", content: "My throat feels scratchy." },
        {
          role: "assistant",
          content: "How long has it been sore, and do you have a fever?",
        },
        { role: "user", content: "Two days, no fever." },
      ],
    });
    expect(res.status).toBe(200);

    const data = res.body.data as AiAssistantResult;
    expect(data.urgency).toBe("general");
    expect(data.departments).toEqual([]);
    expect(data.specialists).toEqual([]);

    const [, init] = firstFetchCall(fetchMock);
    const body = JSON.parse(String(init.body)) as {
      contents: Array<{ role: string }>;
    };
    expect(body.contents.map((item) => item.role)).toEqual([
      "user",
      "model",
      "user",
    ]);
  });

  it("falls back to general urgency when the model returns an unknown value", async () => {
    stubGemini({
      reply: "Feeling tired can have many everyday causes. Rest, hydrate and monitor how you feel.",
      urgency: "whenever",
      redFlags: [],
      departmentSlugs: [],
    });

    const res = await postChat({
      messages: [{ role: "user", content: "I feel a bit tired lately." }],
    });
    expect(res.status).toBe(200);
    expect((res.body.data as AiAssistantResult).urgency).toBe("general");
  });

  it("returns a clean 502 when Gemini fails, times out or returns unusable output", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: "bad key" } }), {
          status: 400,
        })
      )
    );
    let res = await postChat({
      messages: [{ role: "user", content: "I have a cough." }],
    });
    expect(res.status).toBe(502);
    expect(res.body.code).toBe("AI_UPSTREAM_ERROR");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("network down"))
    );
    res = await postChat({
      messages: [{ role: "user", content: "I have a cough." }],
    });
    expect(res.status).toBe(502);
    expect(res.body.code).toBe("AI_UPSTREAM_ERROR");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "not json" }] } }],
          }),
          { status: 200 }
        )
      )
    );
    res = await postChat({
      messages: [{ role: "user", content: "I have a cough." }],
    });
    expect(res.status).toBe(502);
    expect(res.body.code).toBe("AI_UPSTREAM_ERROR");
  });

  it("returns 503 AI_BUSY when Gemini rate-limits the server", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: "quota" } }), {
          status: 429,
        })
      )
    );

    const res = await postChat({
      messages: [{ role: "user", content: "I have a runny nose." }],
    });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("AI_BUSY");
  });
});
