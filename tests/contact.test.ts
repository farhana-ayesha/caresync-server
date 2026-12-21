import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { ContactTicket } from "../src/models/contact-ticket.model.js";
import { setupTestDatabase } from "./helpers/test-db.js";

setupTestDatabase();

const app = createApp();

describe("POST /api/contact", () => {
  it("stores a support ticket and returns its reference", async () => {
    const res = await request(app).post("/api/contact").send({
      name: "Rafiq Ahmed",
      email: "Rafiq.Ahmed@Example.com",
      subject: "Question about an upcoming appointment",
      message:
        "I booked a cardiology consultation for next week and would like to know what documents to bring.",
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.reference).toMatch(/^CS-[0-9A-F]{6}$/);
    expect(res.body.data.status).toBe("open");

    const saved = await ContactTicket.findById(res.body.data.ticketId);
    expect(saved).not.toBeNull();
    expect(saved?.email).toBe("rafiq.ahmed@example.com");
    expect(saved?.status).toBe("open");
    expect(saved?.subject).toBe("Question about an upcoming appointment");
  });

  it("validates required fields with field-level errors", async () => {
    const res = await request(app).post("/api/contact").send({
      name: "A",
      email: "not-an-email",
      subject: "",
      message: "too short",
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    const fields = (res.body.errors as { field: string }[]).map((e) => e.field);
    expect(fields).toEqual(
      expect.arrayContaining(["name", "email", "subject", "message"])
    );
    expect(await ContactTicket.countDocuments()).toBe(0);
  });

  it("rejects submissions from a disallowed browser origin", async () => {
    const res = await request(app)
      .post("/api/contact")
      .set("Origin", "https://evil.example.com")
      .send({
        name: "Rafiq Ahmed",
        email: "rafiq@example.com",
        subject: "Hello there",
        message: "This request comes from a disallowed origin and must be rejected.",
      });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe("FORBIDDEN");
    expect(await ContactTicket.countDocuments()).toBe(0);
  });
});
