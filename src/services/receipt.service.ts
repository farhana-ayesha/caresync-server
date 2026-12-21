import PDFDocument from "pdfkit";
import type { PublicPayment } from "../types/payment.js";

export const RECEIPT_SUPPORT_EMAIL = "support@caresync.com";

export interface ReceiptInput {
  payment: PublicPayment;
  patient: { name: string; email: string };
}

export interface ReceiptLine {
  label: string;
  value: string;
}

export interface ReceiptSection {
  title: string;
  lines: ReceiptLine[];
}

const BRAND_COLOR = "#0f766e";
const TEXT_COLOR = "#0f172a";
const MUTED_COLOR = "#64748b";
const BORDER_COLOR = "#e2e8f0";

/**
 * PDFKit's built-in Helvetica font only supports WinAnsi characters, so every
 * string drawn on the receipt is reduced to plain printable ASCII first.
 * (For example "৳1,200" becomes the ASCII text "BDT 1,200.00".)
 */
export function toAscii(value: string): string {
  return value
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Formats an amount for receipts, e.g. 1200 -> "BDT 1,200.00". */
export function formatReceiptAmount(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `BDT ${safe.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** Formats an instant in Bangladesh time as ASCII text, e.g. "21 Dec 2026, 04:45 pm". */
export function formatReceiptDate(input: string | Date): string {
  const date = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) return "-";
  const formatted = date.toLocaleString("en-GB", {
    timeZone: "Asia/Dhaka",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  return toAscii(formatted);
}

function formatClock(time: string): string {
  const [hourText, minuteText] = time.split(":");
  const hour = Number(hourText ?? 0);
  const minute = minuteText ?? "00";
  if (!Number.isFinite(hour) || !minute) return time;
  const suffix = hour >= 12 ? "PM" : "AM";
  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${displayHour}:${minute} ${suffix}`;
}

/**
 * Builds the receipt's text content as plain data. Keeping this separate from
 * the PDF drawing makes it easy to verify what a receipt does (and does not)
 * contain. Only non-clinical fields are included: never symptoms, notes or
 * prescriptions.
 */
export function buildReceiptSections(input: ReceiptInput): ReceiptSection[] {
  const { payment, patient } = input;
  const appointment = payment.appointment;
  const doctor = appointment.doctor;
  const chamberAddress =
    [doctor.clinicAddress, doctor.area, doctor.city].filter(Boolean).join(", ") || "-";
  const specialization = doctor.department.name
    ? `${doctor.specialization} (${doctor.department.name})`
    : doctor.specialization;
  const paidOn = payment.paidAt ?? payment.createdAt;

  const sections: ReceiptSection[] = [
    {
      title: "Payment confirmation",
      lines: [
        { label: "Payment status", value: "PAID" },
        { label: "Transaction ID", value: payment.tranId },
        { label: "Validation ID", value: payment.valId ?? "-" },
        { label: "Bank transaction ID", value: payment.bankTranId ?? "-" },
        { label: "Payment method", value: payment.paymentMethod ?? "SSLCommerz" },
        { label: "Paid on (Bangladesh time)", value: formatReceiptDate(paidOn) },
      ],
    },
    {
      title: "Billed to",
      lines: [
        { label: "Patient", value: patient.name },
        { label: "Email", value: patient.email || "-" },
      ],
    },
    {
      title: "Appointment details",
      lines: [
        { label: "Doctor", value: doctor.name || "-" },
        { label: "Specialization", value: specialization || "-" },
        { label: "BMDC registration no.", value: doctor.licenseNumber || "-" },
        { label: "Clinic", value: doctor.clinicName || "-" },
        { label: "Chamber address", value: chamberAddress },
        { label: "Date", value: appointment.date },
        {
          label: "Time (Bangladesh time)",
          value: `${formatClock(appointment.startTime)} - ${formatClock(appointment.endTime)}`,
        },
        {
          label: "Consultation type",
          value:
            appointment.mode === "online"
              ? "Online consultation"
              : "In-person visit",
        },
        { label: "Booking reference", value: appointment.id },
      ],
    },
    {
      title: "Fee breakdown",
      lines: [
        { label: "Consultation fee", value: formatReceiptAmount(appointment.fee) },
        { label: "Processing fee", value: formatReceiptAmount(0) },
        { label: "Total paid", value: formatReceiptAmount(payment.amount) },
      ],
    },
  ];

  // Every string is reduced to printable ASCII so the built-in PDF fonts can
  // always render it (the receipt is drawn from these sanitised sections).
  return sections.map((section) => ({
    title: toAscii(section.title),
    lines: section.lines.map((line) => ({
      label: toAscii(line.label),
      value: toAscii(line.value) || "-",
    })),
  }));
}

/** Renders a payment receipt as an A4 PDF document. */
export function buildReceiptPdf(input: ReceiptInput): Promise<Buffer> {
  const payment = input.payment;
  const sections = buildReceiptSections(input);

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 50, bottom: 30, left: 50, right: 50 },
      bufferPages: true,
      info: {
        Title: `CareSync Payment Receipt ${payment.receiptNumber ?? payment.id}`,
        Author: "CareSync",
        Subject: "Consultation payment receipt",
      },
    });

    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    try {
      const left = doc.page.margins.left;
      const contentWidth =
        doc.page.width - left - doc.page.margins.right;
      const right = left + contentWidth;

      // ---- Header ----
      doc
        .font("Helvetica-Bold")
        .fontSize(24)
        .fillColor(BRAND_COLOR)
        .text("CareSync", left, 50);
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor(MUTED_COLOR)
        .text(toAscii("Telehealth & Specialist Care Booking"), left, 80);
      doc
        .font("Helvetica-Bold")
        .fontSize(16)
        .fillColor(TEXT_COLOR)
        .text("PAYMENT RECEIPT", left, 50, { width: contentWidth, align: "right" });
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor(MUTED_COLOR)
        .text(
          toAscii(`Receipt no: ${payment.receiptNumber ?? "-"}`),
          left,
          72,
          { width: contentWidth, align: "right" }
        );
      doc.text(
        toAscii(`Issued: ${formatReceiptDate(payment.paidAt ?? payment.createdAt)}`),
        left,
        86,
        { width: contentWidth, align: "right" }
      );

      doc
        .moveTo(left, 112)
        .lineTo(right, 112)
        .strokeColor(BRAND_COLOR)
        .lineWidth(1.5)
        .stroke();

      // ---- Sections ----
      let y = 128;
      for (const section of sections) {
        doc
          .font("Helvetica-Bold")
          .fontSize(11)
          .fillColor(BRAND_COLOR)
          .text(toAscii(section.title), left, y);
        const titleBottom = doc.y + 4;
        doc
          .moveTo(left, titleBottom)
          .lineTo(right, titleBottom)
          .strokeColor(BORDER_COLOR)
          .lineWidth(0.5)
          .stroke();
        y = titleBottom + 8;

        for (const line of section.lines) {
          const isTotal = section.title === "Fee breakdown" && line.label === "Total paid";
          const fontName = isTotal ? "Helvetica-Bold" : "Helvetica";
          const label = toAscii(line.label);
          const value = toAscii(line.value);
          const valueColumnX = left + 200;
          const valueColumnWidth = contentWidth - 200;

          doc.font(fontName).fontSize(9.5);
          const labelHeight = doc.heightOfString(label, { width: 190 });
          const valueHeight = doc.heightOfString(value, {
            width: valueColumnWidth,
            align: "right",
          });

          doc.fillColor(MUTED_COLOR).text(label, left, y, { width: 190 });
          doc
            .fillColor(TEXT_COLOR)
            .text(value, valueColumnX, y, {
              width: valueColumnWidth,
              align: "right",
            });

          y += Math.max(labelHeight, valueHeight) + 4;
        }
        y += 10;
      }

      // ---- Footer on every page ----
      const range = doc.bufferedPageRange();
      for (let index = range.start; index < range.start + range.count; index += 1) {
        doc.switchToPage(index);
        const footerY = doc.page.height - doc.page.margins.bottom - 42;
        doc
          .moveTo(left, footerY - 6)
          .lineTo(right, footerY - 6)
          .strokeColor(BORDER_COLOR)
          .lineWidth(0.5)
          .stroke();
        doc.font("Helvetica").fontSize(7.5).fillColor(MUTED_COLOR);
        const footerText = (text: string, offset: number) =>
          doc.text(toAscii(text), left, footerY + offset, {
            width: contentWidth,
            align: "center",
            lineBreak: false,
          });
        footerText(
          "This is a computer-generated receipt and does not require a signature.",
          0
        );
        footerText(
          "It contains no clinical information such as symptoms, consultation notes or prescriptions.",
          11
        );
        footerText(
          `Questions about this payment? Contact ${RECEIPT_SUPPORT_EMAIL}.`,
          22
        );
      }

      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}
