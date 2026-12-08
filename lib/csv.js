/* RFC-4180-ish CSV parser (quotes, escaped quotes, CRLF, BOM) + column auto-mapping. */
export function parseCSV(text) {
  const s = String(text || "").replace(/^﻿/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; } else q = false;
      } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  if (!rows.length) return { headers: [], rows: [] };
  const headers = rows[0].map((h) => h.trim());
  return { headers, rows: rows.slice(1).map((r) => headers.map((_, i) => (r[i] ?? "").trim())) };
}

export const IMPORT_FIELDS = {
  b2b: [
    ["name", "Company name"], ["industry", "Industry"], ["website", "Website"], ["address", "Street address"],
    ["city", "City"], ["locations_count", "Number of locations"], ["phone", "Company phone"], ["email", "Company email"],
    ["linkedin", "Company LinkedIn"], ["instagram", "Instagram"], ["existing_supplier", "Existing floral supplier"],
    ["purchase_frequency", "Purchase frequency"], ["est_order_qty", "Est. order quantity"],
    ["est_monthly_budget", "Est. monthly budget"], ["annual_potential", "Annual contract potential"],
    ["lead_source", "Lead source"], ["lead_score", "Lead score"], ["next_follow_up", "Next follow-up date"], ["notes", "Notes"],
    ["contact_name", "Decision-maker full name"], ["contact_first_name", "Decision-maker first name"],
    ["contact_last_name", "Decision-maker last name"], ["contact_title", "Decision-maker job title"],
    ["contact_email", "Decision-maker email"], ["contact_phone", "Decision-maker phone"], ["contact_linkedin", "Decision-maker LinkedIn"],
  ],
  b2c: [
    ["name", "Full name"], ["first_name", "First name"], ["last_name", "Last name"], ["email", "Email"], ["phone", "Phone"],
    ["instagram", "Instagram"], ["preferred_channel", "Preferred channel"], ["occasion", "Occasion"],
    ["requested_arrangement", "Requested arrangement"], ["preferred_colours", "Preferred colours"], ["budget", "Budget"],
    ["required_date", "Required date"], ["fulfillment_pref", "Delivery or pickup"], ["lead_source", "Lead source"],
    ["consent_type", "Consent (none / implied / express)"], ["next_follow_up", "Next follow-up date"], ["notes", "Notes"],
  ],
};

const SYNONYMS = {
  b2b: {
    name: ["company name", "company", "account name", "organization", "organisation", "business name"],
    industry: ["primary industry", "industry", "sub-industry", "sector"],
    website: ["website", "company website", "domain", "url"],
    address: ["company street address", "street address", "address", "company address"],
    city: ["company city", "city"],
    locations_count: ["number of locations", "locations"],
    phone: ["company hq phone", "company phone", "corporate phone", "hq phone", "main phone", "phone"],
    email: ["company email", "general email"],
    linkedin: ["company linkedin url", "company linkedin", "linkedin company"],
    instagram: ["instagram", "instagram handle"],
    contact_name: ["full name", "contact name", "name", "decision maker"],
    contact_first_name: ["first name", "firstname"],
    contact_last_name: ["last name", "lastname", "surname"],
    contact_title: ["job title", "title", "position"],
    contact_email: ["email address", "email", "work email", "business email", "contact email"],
    contact_phone: ["direct phone number", "direct phone", "mobile phone", "contact phone", "mobile"],
    contact_linkedin: ["linkedin contact profile url", "person linkedin url", "linkedin url", "linkedin profile"],
    est_monthly_budget: ["monthly budget", "est. monthly budget"],
    annual_potential: ["annual potential", "annual contract potential"],
    lead_source: ["lead source", "source"],
    notes: ["notes", "comments"],
  },
  b2c: {
    name: ["full name", "name", "customer name", "contact name"],
    first_name: ["first name", "firstname"],
    last_name: ["last name", "lastname", "surname"],
    email: ["email", "email address", "e-mail"],
    phone: ["phone", "phone number", "mobile", "cell"],
    instagram: ["instagram", "ig", "instagram username"],
    occasion: ["occasion", "event", "event type"],
    requested_arrangement: ["arrangement", "requested arrangement", "product", "items"],
    preferred_colours: ["colours", "colors", "preferred colours", "preferred colors"],
    budget: ["budget"],
    required_date: ["event date", "date needed", "required date", "date"],
    lead_source: ["lead source", "source"],
    notes: ["notes", "comments", "message"],
  },
};

export function guessMapping(headers, kind) {
  const syn = SYNONYMS[kind];
  const used = new Set();
  return headers.map((h) => {
    const n = h.toLowerCase().replace(/\s+/g, " ").trim();
    for (const [field, words] of Object.entries(syn)) {
      if (used.has(field)) continue;
      if (words.includes(n)) { used.add(field); return field; }
    }
    return "";
  });
}
