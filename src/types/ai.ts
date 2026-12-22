import type { PublicDoctor } from "./catalog.js";

/** How quickly the assistant thinks the patient should seek care. */
export const AI_URGENCIES = ["emergency", "urgent", "routine", "general"] as const;

export type AiUrgency = (typeof AI_URGENCIES)[number];

/** One turn in the AI Health Assistant conversation. */
export interface AiChatMessage {
  role: "user" | "assistant";
  content: string;
}

/** A department suggestion matched to a real active CareSync department. */
export interface AiDepartmentSuggestion {
  id: string;
  name: string;
  slug: string;
  description: string;
  doctorCount: number;
}

/** Response of POST /api/ai/chat. */
export interface AiAssistantResult {
  reply: string;
  urgency: AiUrgency;
  /** Warning signs that mean the patient should seek urgent care. */
  redFlags: string[];
  departments: AiDepartmentSuggestion[];
  specialists: PublicDoctor[];
  disclaimer: string;
  model: string;
}

/** Response of GET /api/ai/status. */
export interface AiStatus {
  enabled: boolean;
  disclaimer: string;
}
