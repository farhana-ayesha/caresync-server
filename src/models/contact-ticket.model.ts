import mongoose, { Schema, type HydratedDocument, type Model } from "mongoose";

export const TICKET_STATUSES = ["open", "in-progress", "resolved"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export interface IContactTicket {
  name: string;
  email: string;
  subject: string;
  message: string;
  status: TicketStatus;
  createdAt: Date;
  updatedAt: Date;
}

export type ContactTicketDocument = HydratedDocument<IContactTicket>;

const contactTicketSchema = new Schema<IContactTicket>(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 160 },
    subject: { type: String, required: true, trim: true, minlength: 3, maxlength: 120 },
    message: { type: String, required: true, trim: true, minlength: 10, maxlength: 2000 },
    status: { type: String, enum: TICKET_STATUSES, default: "open", required: true },
  },
  { timestamps: true }
);

contactTicketSchema.index({ status: 1, createdAt: -1 });

export const ContactTicket: Model<IContactTicket> =
  (mongoose.models.ContactTicket as Model<IContactTicket> | undefined) ??
  mongoose.model<IContactTicket>("ContactTicket", contactTicketSchema);
