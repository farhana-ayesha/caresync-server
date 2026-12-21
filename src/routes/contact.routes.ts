import { Router } from "express";
import { z } from "zod";
import { sendSuccess } from "../lib/api-response.js";
import { ContactTicket } from "../models/contact-ticket.model.js";

export const contactRouter = Router();

const contactSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(80, "Name must be at most 80 characters"),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Please enter a valid email address"),
  subject: z
    .string()
    .trim()
    .min(3, "Subject must be at least 3 characters")
    .max(120, "Subject must be at most 120 characters"),
  message: z
    .string()
    .trim()
    .min(10, "Message must be at least 10 characters")
    .max(2000, "Message must be at most 2000 characters"),
});

// POST /api/contact — anyone can submit a support ticket from the contact page.
contactRouter.post("/", async (req, res) => {
  const data = contactSchema.parse(req.body);
  const ticket = await ContactTicket.create(data);
  const ticketId = ticket._id.toString();

  return sendSuccess(res, {
    status: 201,
    message: "Your message has been received. Our support team will reply by email.",
    data: {
      ticketId,
      reference: `CS-${ticketId.slice(-6).toUpperCase()}`,
      status: ticket.status,
      createdAt: ticket.createdAt.toISOString(),
    },
  });
});
