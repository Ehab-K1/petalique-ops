/*
 * Business-card reading with Claude (Anthropic API). Optional: it only runs
 * when ANTHROPIC_API_KEY is set in the environment.
 */
import { INDUSTRIES } from "./crm-constants.js";

export const CARD_MODEL = process.env.ANTHROPIC_MODEL || "claude-haiku-5-5";

export function cardScanEnabled() {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

const TOOL = {
  name: "record_contact",
  description: "Record the contact details printed on one business card.",
  input_schema: {
    type: "object",
    properties: {
      readable: { type: "boolean", description: "false when the photo is not a business card or can't be read" },
      person_name: { type: "string", description: "The person's full name, as printed" },
      job_title: { type: "string" },
      company: { type: "string", description: "Business or organisation name" },
      industry: { type: "string", enum: INDUSTRIES, description: "Best fit for the company, only if the card makes it clear" },
      email: { type: "string" },
      phone: { type: "string", description: "Office or main number, as printed" },
      mobile: { type: "string", description: "Cell number, if listed separately" },
      website: { type: "string" },
      address: { type: "string", description: "Street address without the city" },
      city: { type: "string" },
      instagram: { type: "string", description: "Instagram handle, with @" },
      linkedin: { type: "string" },
    },
    required: ["readable"],
  },
};

const PROMPT = "This is a photo of a business card someone handed to a florist. Read it and call record_contact with exactly what is printed on it. Leave out anything that isn't on the card rather than guessing. Keep phone numbers and spelling as printed.";

const clean = (v, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/* Normalise the model's answer into the lead form's fields. Exported for tests. */
export function cardToLead(input) {
  const i = input || {};
  const company = clean(i.company);
  const person = clean(i.person_name, 120);
  const phone = clean(i.phone, 40);
  const mobile = clean(i.mobile, 40);
  const industry = INDUSTRIES.includes(i.industry) ? i.industry : "";
  const website = clean(i.website).replace(/^https?:\/\//i, "").replace(/\/$/, "");
  const readable = i.readable !== false && Boolean(company || person || i.email || phone || mobile);
  return {
    readable,
    kind: company ? "b2b" : "b2c",
    company,
    industry,
    website,
    address: clean(i.address),
    city: clean(i.city, 80),
    company_phone: phone,
    instagram: clean(i.instagram, 80),
    linkedin: clean(i.linkedin),
    contact: {
      name: person,
      title: clean(i.job_title, 120),
      email: clean(i.email, 160).toLowerCase(),
      phone: mobile || phone,
      linkedin: clean(i.linkedin),
    },
  };
}

export async function readBusinessCard(base64Jpeg, mime = "image/jpeg") {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: CARD_MODEL,
      max_tokens: 800,
      tools: [TOOL],
      tool_choice: { type: "tool", name: TOOL.name },
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: mime, data: base64Jpeg } },
          { type: "text", text: PROMPT },
        ],
      }],
    }),
    signal: AbortSignal.timeout(25000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `status ${res.status}`;
    const err = new Error(`Card reader error: ${msg}`);
    err.status = res.status;
    throw err;
  }
  const use = (data.content || []).find((c) => c.type === "tool_use");
  return cardToLead(use?.input);
}
