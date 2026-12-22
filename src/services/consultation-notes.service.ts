import PDFDocument from "pdfkit";
import type { PublicAppointment } from "../types/appointment.js";
import { formatReceiptDate, toAscii } from "./receipt.service.js";

export interface ConsultationNotesInput {
  appointment: PublicAppointment;
  patientName: string;
}

const BRAND_COLOR = "#0f766e";
const TEXT_COLOR = "#0f172a";
const MUTED_COLOR = "#64748b";
const BORDER_COLOR = "#e2e8f0";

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
 * Renders the doctor's consultation notes and digital prescription as a
 * downloadable A4 PDF. Like receipts, every string is reduced to printable
 * ASCII so the built-in PDF fonts can always render it.
 */
export function buildConsultationNotesPdf(
  input: ConsultationNotesInput
): Promise<Buffer> {
  const { appointment, patientName } = input;
  const doctor = appointment.doctor;

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 50, bottom: 60, left: 50, right: 50 },
      bufferPages: true,
      info: {
        Title: `CareSync Consultation Notes ${appointment.id}`,
        Author: "CareSync",
        Subject: "Consultation notes and digital prescription",
      },
    });

    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    try {
      const left = doc.page.margins.left;
      const contentWidth = doc.page.width - left - doc.page.margins.right;
      const right = left + contentWidth;
      const bottomLimit = () =>
        doc.page.height - doc.page.margins.bottom - 54;

      const ensureSpace = (needed: number) => {
        if (doc.y + needed > bottomLimit()) {
          doc.addPage();
        }
      };

      const addHeading = (title: string) => {
        ensureSpace(34);
        doc.moveDown(0.9);
        doc
          .font("Helvetica-Bold")
          .fontSize(11)
          .fillColor(BRAND_COLOR)
          .text(toAscii(title), left, doc.y, { width: contentWidth });
        const lineY = doc.y + 3;
        doc
          .moveTo(left, lineY)
          .lineTo(right, lineY)
          .strokeColor(BORDER_COLOR)
          .lineWidth(0.5)
          .stroke();
        doc.x = left;
        doc.y = lineY + 8;
      };

      const addText = (
        value: string,
        options: { bold?: boolean; muted?: boolean; size?: number } = {}
      ) => {
        const text = toAscii(value);
        if (!text) return;
        ensureSpace(20);
        doc
          .font(options.bold ? "Helvetica-Bold" : "Helvetica")
          .fontSize(options.size ?? 9.5)
          .fillColor(options.muted ? MUTED_COLOR : TEXT_COLOR)
          .text(text, left, doc.y, { width: contentWidth, lineGap: 2 });
        doc.x = left;
      };

      const addInfoRows = (rows: Array<{ label: string; value: string }>) => {
        const labelWidth = 150;
        const valueWidth = contentWidth - labelWidth - 10;
        for (const row of rows) {
          const label = toAscii(row.label);
          const value = toAscii(row.value) || "-";
          doc.font("Helvetica").fontSize(9);
          const labelHeight = doc.heightOfString(label, { width: labelWidth });
          const valueHeight = doc.heightOfString(value, { width: valueWidth });
          const rowHeight = Math.max(labelHeight, valueHeight) + 4;
          ensureSpace(rowHeight);
          const y = doc.y;
          doc.fillColor(MUTED_COLOR).text(label, left, y, { width: labelWidth });
          doc
            .fillColor(TEXT_COLOR)
            .text(value, left + labelWidth + 10, y, { width: valueWidth });
          doc.x = left;
          doc.y = y + rowHeight;
        }
      };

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
        .text("CONSULTATION NOTES", left, 50, {
          width: contentWidth,
          align: "right",
        });
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor(MUTED_COLOR)
        .text(toAscii(`Appointment ref: ${appointment.id}`), left, 74, {
          width: contentWidth,
          align: "right",
        })
        .text(
          toAscii(
            `Issued: ${formatReceiptDate(appointment.completedAt ?? appointment.updatedAt)}`
          ),
          left,
          88,
          { width: contentWidth, align: "right" }
        );
      doc
        .moveTo(left, 112)
        .lineTo(right, 112)
        .strokeColor(BRAND_COLOR)
        .lineWidth(1.5)
        .stroke();
      doc.x = left;
      doc.y = 126;

      // ---- Visit details ----
      const chamberAddress =
        [doctor.clinicAddress, doctor.area, doctor.city]
          .filter(Boolean)
          .join(", ") || "-";
      const department = doctor.department.name
        ? `${doctor.specialization} (${doctor.department.name})`
        : doctor.specialization;

      addInfoRows([
        { label: "Patient", value: patientName },
        { label: "Doctor", value: doctor.name || "-" },
        { label: "Specialization", value: department || "-" },
        { label: "BMDC registration no.", value: doctor.licenseNumber || "-" },
        {
          label: "Consultation date",
          value: `${appointment.date} (Bangladesh time)`,
        },
        {
          label: "Time",
          value: `${formatClock(appointment.startTime)} - ${formatClock(appointment.endTime)}`,
        },
        {
          label: "Consultation type",
          value:
            appointment.mode === "online"
              ? "Online consultation"
              : "In-person visit",
        },
        { label: "Clinic", value: doctor.clinicName || "-" },
        { label: "Chamber address", value: chamberAddress },
      ]);

      // ---- Clinical content ----
      addHeading("Presenting symptoms");
      addText(appointment.symptoms);

      addHeading("Consultation notes");
      addText(
        appointment.consultationNotes ?? "No consultation notes were recorded."
      );

      addHeading("Digital prescription");
      const prescription = appointment.prescription;
      if (prescription) {
        prescription.medications.forEach((medication, index) => {
          addText(
            `${index + 1}. ${medication.name} - ${medication.dosage} - ${medication.frequency} - ${medication.duration}`,
            { bold: true }
          );
          if (medication.instructions) {
            addText(`Instructions: ${medication.instructions}`, {
              muted: true,
              size: 9,
            });
          }
        });
        if (prescription.advice) {
          addText(`General advice: ${prescription.advice}`, { size: 9.5 });
        }
      } else {
        addText("No digital prescription was issued for this consultation.", {
          muted: true,
        });
      }

      // ---- Footer on every page ----
      const range = doc.bufferedPageRange();
      for (let index = range.start; index < range.start + range.count; index += 1) {
        doc.switchToPage(index);
        const footerY = doc.page.height - doc.page.margins.bottom - 38;
        doc
          .moveTo(left, footerY - 8)
          .lineTo(right, footerY - 8)
          .strokeColor(BORDER_COLOR)
          .lineWidth(0.5)
          .stroke();
        doc.font("Helvetica").fontSize(7.5).fillColor(MUTED_COLOR);
        doc.text(
          toAscii(
            "Computer-generated record issued by the treating doctor through CareSync."
          ),
          left,
          footerY,
          { width: contentWidth, align: "center", lineBreak: false }
        );
        doc.text(
          toAscii(
            "It supports, but does not replace, professional medical advice or emergency care."
          ),
          left,
          footerY + 11,
          { width: contentWidth, align: "center", lineBreak: false }
        );
      }

      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}
