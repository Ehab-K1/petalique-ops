/*
 * The emails the app sends to clients: their default wording, the studio's
 * edits to it, and turning one into a subject, a plain-text body and an HTML
 * body. Pure functions, no database, so all of it is unit-tested.
 *
 * Wording uses {placeholders}. A placeholder that has nothing to say comes out
 * empty, and a line left empty by it disappears, so "{balance_line}" on a booking
 * with nothing owing leaves no gap.
 */

import { isoDate, todayISO, shortDate } from "../dates.js";

const DOC = ["first_name", "number", "link", "business"];
const BAL = [...DOC, "balance", "due_date", "event_short"];
export const KINDS = {
  quote_sent: { label: "Quote sent", when: "When you press Email to client on a quote.", button: "Open your quote", group: "docs",
    vars: [...DOC, "total", "deposit", "for_event", "sign_line"] },
  invoice_sent: { label: "Invoice sent", when: "When you press Email to client on an invoice.", button: "Open your invoice", group: "docs",
    vars: [...DOC, "total", "due_line", "pay_line"] },
  booked: { label: "Booked", when: "When a client signs online and pays the deposit, or signs a quote with no deposit.", button: "Your booking", group: "money",
    vars: [...DOC, "for_event_short", "paid_line", "balance_line"] },
  receipt: { label: "Payment received", when: "When a client pays a balance by card on their link.", button: "Your receipt", group: "money",
    vars: [...DOC, "amount", "paid_date", "remaining_line"] },
  balance_before: { label: "Before the balance is due", when: "Days before the due date, set under Sending.", button: "Pay the balance", group: "remind", vars: BAL },
  balance_due: { label: "On the due date", when: "The morning the balance is due.", button: "Pay the balance", group: "remind", vars: BAL },
  balance_after: { label: "After the due date", when: "Days after, if it's still unpaid. Sent once.", button: "Pay the balance", group: "remind", vars: BAL },
  inquiry: { label: "Request received", when: "When someone sends the order form with an email address. Once a day per address.", button: "", group: "orders",
    vars: ["first_name", "business", "items", "for_date"] },
  delivered: { label: "Delivered", when: "When a delivery is marked delivered, by you or the courier.", button: "See the photo", group: "orders",
    vars: ["first_name", "business", "to_recipient", "delivered_when", "photo_line"] },
  review: { label: "Review request", when: "9 a.m. the day after a delivery or pickup. Once in six months per customer.", button: "Leave a review", group: "orders",
    vars: ["first_name", "business", "review_link"] },
};

export const GROUPS = [
  ["docs", "Quotes and invoices"],
  ["money", "Bookings and payments"],
  ["remind", "Balance reminders"],
  ["orders", "Orders"],
];

/* what each placeholder turns into, for the wording editor */
export const VAR_HELP = {
  first_name: "the client's first name",
  business: "your business name",
  number: "the quote or invoice number",
  link: "the page for this quote or invoice (shown as a button)",
  total: "the total",
  deposit: "the deposit",
  balance: "what's left to pay",
  amount: "what they just paid",
  for_event: "“ for ” and the event date, when there is one",
  for_event_short: "the same, for a subject line",
  event_short: "the event date, or the number when there's none",
  sign_line: "how to sign and pay the deposit, when signing is on",
  pay_line: "“You can pay it by card”, when cards are on",
  due_line: "“, due ” and the invoice's due date",
  due_date: "the day the balance is due",
  paid_line: "the deposit received and when",
  balance_line: "the balance and when it's due",
  paid_date: "the day they paid",
  remaining_line: "what's left after this payment",
  items: "what they asked for",
  for_date: "“ for ” and the date they asked for",
  to_recipient: "“ for ” and the recipient, when it's a gift",
  delivered_when: "when it was delivered",
  photo_line: "the door photo's link, when there is one",
  review_link: "your Google review link",
};

export const DEFAULT_TEMPLATES = {
  quote_sent: {
    subject: "Your quote from {business}: {number}",
    body: "Hi {first_name},\n\nHere's your quote{for_event}. Everything we talked about is on it.\n\n{link}\n\n{sign_line}\n\nIf you'd like anything changed, use Ask for changes on the same page, or just reply to this email.",
  },
  invoice_sent: {
    subject: "Invoice {number} from {business}",
    body: "Hi {first_name},\n\nYour invoice {number} for {total} is ready{due_line}.\n\n{link}\n\n{pay_line}",
  },
  booked: {
    subject: "You're booked{for_event_short}",
    body: "Hi {first_name},\n\nYour date is held. Thank you for choosing {business}.\n\n{paid_line}\n\nYour quote, your signature and your receipt are all on this page, any time:\n\n{link}\n\n{balance_line}",
  },
  receipt: {
    subject: "Payment received: {amount}",
    body: "Hi {first_name},\n\nWe received {amount} for {number} on {paid_date}, thank you. {remaining_line}\n\n{link}",
  },
  balance_before: {
    subject: "Your balance for {event_short} is due {due_date}",
    body: "Hi {first_name},\n\nA reminder that the balance of {balance} for {number} is due on {due_date}.\n\n{link}\n\nIf you've already sent it another way, reply and we'll mark it paid.",
  },
  balance_due: {
    subject: "Your balance is due today",
    body: "Hi {first_name},\n\nThe balance of {balance} for {number} is due today.\n\n{link}\n\nIf you've already sent it another way, reply and we'll mark it paid.",
  },
  balance_after: {
    subject: "Your balance for {number} is still open",
    body: "Hi {first_name},\n\nThe balance of {balance} for {number} was due on {due_date} and we haven't received it yet.\n\n{link}\n\nIf something's come up, reply to this email and we'll work it out together.",
  },
  inquiry: {
    subject: "We got your request",
    body: "Hi {first_name},\n\nThanks for reaching out to {business}. We read every request ourselves and will get back to you within one business day.\n\nWhat you asked for: {items}{for_date}.\n\nIf anything changes in the meantime, reply to this email.",
  },
  delivered: {
    subject: "Your flowers were delivered",
    body: "Hi {first_name},\n\nYour flowers{to_recipient} were delivered {delivered_when}.{photo_line}\n\nThank you for ordering from {business}.",
  },
  review: {
    subject: "How did we do?",
    body: "Hi {first_name},\n\nThank you for ordering from {business}. If you have a minute, a Google review helps people near you find us:\n\n{review_link}\n\nIf anything wasn't right, reply to this email and we'll make it right.",
  },
};

export const DEFAULT_EMAILS = {
  enabled: false,
  fromName: "",
  fromAddress: "",
  replyTo: "",
  reviewUrl: "",
  dailyLimit: 100,
  reminders: { before: 7, onDay: true, after: 2 },
  off: [], // kinds switched off
  templates: {}, // only the kinds the studio changed: { kind: { subject, body } }
};

const clampInt = (v, lo, hi, d) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

export function mergeEmails(stored) {
  const s = stored && typeof stored === "object" ? stored : {};
  const templates = {};
  for (const [k, t] of Object.entries(s.templates || {})) {
    if (!KINDS[k] || !t || typeof t !== "object") continue;
    const subject = String(t.subject ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
    const body = String(t.body ?? "").replace(/\r\n/g, "\n").trim().slice(0, 4000);
    if (subject || body) templates[k] = { subject: subject || DEFAULT_TEMPLATES[k].subject, body: body || DEFAULT_TEMPLATES[k].body };
  }
  const r = s.reminders || {};
  return {
    enabled: !!s.enabled,
    fromName: String(s.fromName || "").replace(/[<>"\r\n]/g, "").trim().slice(0, 80),
    fromAddress: EMAIL.test(String(s.fromAddress || "").trim()) ? String(s.fromAddress).trim().toLowerCase() : "",
    replyTo: EMAIL.test(String(s.replyTo || "").trim()) ? String(s.replyTo).trim().toLowerCase() : "",
    reviewUrl: /^https:\/\/\S+$/.test(String(s.reviewUrl || "").trim()) ? String(s.reviewUrl).trim().slice(0, 500) : "",
    dailyLimit: clampInt(s.dailyLimit, 10, 5000, 100),
    reminders: { before: clampInt(r.before, 1, 30, 7), onDay: r.onDay === undefined ? true : !!r.onDay, after: clampInt(r.after, 0, 30, 2) },
    off: [...new Set((Array.isArray(s.off) ? s.off : []).filter((k) => KINDS[k]))],
    templates,
  };
}

export function templateFor(settings, kind) {
  return settings?.templates?.[kind] || DEFAULT_TEMPLATES[kind];
}

export const firstName = (name) => {
  const s = String(name || "").trim().split(/\s+/)[0] || "";
  return s && !/^erased$/i.test(s) ? s : "there";
};

/* Replace {placeholders}; a line that held only empty placeholders goes away. */
export function fill(text, vars) {
  const lines = String(text || "").split("\n");
  const out = [];
  for (const line of lines) {
    let hadKey = false;
    let allEmpty = true;
    const filled = line.replace(/\{([a-z_]+)\}/g, (_, key) => {
      hadKey = true;
      const v = vars[key];
      const s = v == null ? "" : String(v);
      if (s) allEmpty = false;
      return s;
    });
    if (hadKey && allEmpty && !filled.trim()) continue;
    out.push(filled);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n")
    // "at 4:27 p.m." followed by the sentence's own full stop
    .replace(/\b([ap])\.m\.\./g, "$1.m.")
    .trim();
}

const escapeHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const URL_RE = /https?:\/\/[^\s<>"]+/g;

/*
 * The studio's brand at the top (its name with the second word under it, as on
 * the invoices), one paragraph per blank line, a link alone in a paragraph drawn
 * as a button, and the footer CASL needs: who sent it, where they are, and for
 * review requests a way to stop them.
 */
export function renderHtml({ text, button, business, footerLines = [], unsubscribeUrl = "", brandColor = "#7a1e2a" }) {
  const name = String(business?.name || "").trim();
  const [first, ...rest] = name.split(" ");
  const paras = String(text || "").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const body = paras.map((p) => {
    if (/^https?:\/\/\S+$/.test(p) && button) {
      return `<p style="margin:22px 0"><a href="${escapeHtml(p)}" style="display:inline-block;background:${brandColor};color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:999px;font-size:15px">${escapeHtml(button)}</a></p>`;
    }
    const html = escapeHtml(p).replace(/\n/g, "<br>").replace(URL_RE, (u) => `<a href="${u}" style="color:${brandColor}">${u}</a>`);
    return `<p style="margin:0 0 14px">${html}</p>`;
  }).join("");
  const foot = [...footerLines.filter(Boolean).map(escapeHtml),
    unsubscribeUrl ? `<a href="${escapeHtml(unsubscribeUrl)}" style="color:#8a7d74">Stop review requests and offers</a>` : ""].filter(Boolean).join("<br>");
  return `<!doctype html><html><body style="margin:0;background:#f4eee4;padding:24px 12px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#2b2220">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fffdf9;border-radius:16px;border:1px solid #ebe3d6">
<tr><td style="padding:28px 32px 8px;text-align:center">
<div style="font-family:'Bodoni 72','Didot',Georgia,serif;font-size:28px;color:${brandColor};line-height:1">${escapeHtml(first || "")}</div>
${rest.length ? `<div style="font-size:11px;font-weight:700;letter-spacing:0.34em;color:${brandColor};margin-top:5px;text-transform:uppercase">${escapeHtml(rest.join(" "))}</div>` : ""}
</td></tr>
<tr><td style="padding:18px 32px 10px;font-size:15px;line-height:1.6">${body}</td></tr>
<tr><td style="padding:6px 32px 26px;font-size:12px;line-height:1.6;color:#8a7d74;border-top:1px solid #f0e9de">${foot}</td></tr>
</table></td></tr></table></body></html>`;
}

/*
 * One email ready to send. `vars` are the placeholders for this client and this
 * document; `business` is the studio's details from Settings.
 */
export function renderEmail({ kind, settings, vars, business, unsubscribeUrl = "", button = "" }) {
  const t = templateFor(settings, kind);
  const all = {
    business: business?.name || "",
    ...vars,
  };
  const subject = fill(t.subject, all).replace(/\s+/g, " ").trim().slice(0, 200) || KINDS[kind]?.label || "A message";
  const main = fill(t.body, all);
  const footerLines = [
    business?.name,
    [business?.phone, business?.email].filter(Boolean).join(" · "),
    business?.address,
  ];
  const signature = [business?.name, [business?.phone, business?.email].filter(Boolean).join(" · ")].filter(Boolean).join("\n");
  const text = [main, signature, business?.address || "", unsubscribeUrl ? `Stop review requests and offers: ${unsubscribeUrl}` : ""]
    .filter(Boolean).join("\n\n");
  const html = renderHtml({ text: main, button: button || KINDS[kind]?.button || "", business, footerLines, unsubscribeUrl });
  return { subject, text, html };
}

/*
 * Which balance reminder is due today, if any: "before" from `before` days ahead
 * until the day, "due" on the day, "after" from `after` days late for three days.
 */
export function reminderStage(dueISO, today, reminders = DEFAULT_EMAILS.reminders) {
  if (!dueISO || !today) return "";
  const days = Math.round((Date.parse(`${dueISO}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  if (days > 0 && days <= (reminders.before ?? 7)) return "before";
  if (days === 0 && reminders.onDay !== false) return "due";
  const late = -days;
  const after = reminders.after ?? 2;
  if (after > 0 && late >= after && late < after + 3) return "after";
  return "";
}

/* "Saturday, June 13" for a YYYY-MM-DD day */
export const longDate = (iso) => {
  const d = isoDate(iso);
  if (!d) return "";
  const [y, m, day] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
};

/* what a test email and the wording preview show: a made-up client and booking */
export function sampleVars(kind, base, settings = {}) {
  const due = longDate(new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10));
  return {
    first_name: "Amira", number: kind === "invoice_sent" ? "INV-1042" : "Q-1042", link: base,
    total: "$2,486.00", balance: "$1,740.20", deposit: "$745.80", amount: "$745.80",
    for_event: " for Saturday, June 13, 2026", for_event_short: " for Saturday, June 13", event_short: "June 13",
    due_date: due, due_line: `, due ${due}`, paid_date: shortDate(todayISO()),
    sign_line: "If it looks right, sign it on that page and pay the $745.80 deposit to hold your date.",
    pay_line: "You can pay it by card on that page.",
    paid_line: `We received your $745.80 deposit on ${shortDate(todayISO())}.`,
    balance_line: `The balance of $1,740.20 is due by ${due}. We'll send a reminder before then.`,
    remaining_line: "$1,740.20 is left to pay.",
    items: "Hand-tied bridal bouquet, 6 bridesmaid bouquets", for_date: ` for ${due}`,
    to_recipient: " for Layla", delivered_when: "today at 2:40 p.m.",
    photo_line: `\n\nHere's the photo taken at the door:\n\n${base}`,
    review_link: settings.reviewUrl || "https://g.page/r/your-review-link",
  };
}
