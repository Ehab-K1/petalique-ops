/*
 * Pure rules for quotes and invoices that clients sign and pay online: the
 * amounts, the fingerprint of what was signed, and what a link lets a client do.
 * No database here, so all of it is unit-tested.
 */
import crypto from "crypto";
import { isoDate } from "../dates.js";

export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const toCents = (n) => Math.round(round2(n) * 100);

/* Same formula as invoiceTotals in lib/db.js. */
export function docTotals(inv) {
  const items = Array.isArray(inv?.items) ? inv.items : [];
  const subtotal = items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.price) || 0), 0);
  const discount = Number(inv?.discount) || 0;
  const taxable = Math.max(0, subtotal - discount);
  const tax = taxable * ((Number(inv?.tax_rate) || 0) / 100);
  return { subtotal, discount, tax, total: taxable + tax };
}

export function depositFor(inv) {
  const pct = Math.min(100, Math.max(0, Number(inv?.deposit_pct) || 0));
  if (!pct) return 0;
  return round2(docTotals(inv).total * (pct / 100));
}

export const termsHash = (text) => crypto.createHash("sha256").update(String(text || "").trim()).digest("hex");

/*
 * What a client signs: the lines, prices, tax, discount, deposit, event dates,
 * booking steps and the studio's booking terms. Contact details and the
 * "valid until" date are left out, so fixing a phone number or extending a
 * quote doesn't ask the client to sign again.
 */
export function fingerprint(inv, terms = "") {
  const items = (Array.isArray(inv?.items) ? inv.items : []).map((it) => {
    const line = [
      String(it.section || "").trim(),
      String(it.name ?? it.desc ?? "").trim(),
      String(it.detail || "").trim(),
      Number(it.qty) || 0,
      round2(it.price),
    ];
    // a rental's day is part of what's signed; lines without one fingerprint as before
    if (Number(it.rental_id) > 0) line.push(["rental", Number(it.rental_id), isoDate(it.rental_date) || ""]);
    return line;
  });
  const t = docTotals(inv);
  const canonical = JSON.stringify({
    v: 1,
    number: String(inv?.number || ""),
    items,
    tax_rate: Number(inv?.tax_rate) || 0,
    discount: round2(inv?.discount),
    total: round2(t.total),
    deposit_pct: Number(inv?.deposit_pct) || 0,
    deposit: depositFor(inv),
    event_date: String(inv?.event_date || "").trim(),
    notes: String(inv?.notes || "").trim(),
    terms: String(terms || "").trim(),
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

/*
 * What the link offers, as one word plus the numbers the page needs.
 *   sign        sign (and pay the deposit, when there is one and cards are on)
 *   pay         signed, deposit not paid yet, cards on
 *   awaiting    signed, deposit not paid, cards off: the studio collects it
 *   booked      accepted; with canPayBalance the client can pay what's left by card
 *               (on accepted quotes paidOnDoc is everything paid on the booking)
 *   expired / closed / view   nothing to do
 *   pay_balance an invoice with money owing, cards on
 *   paid        an invoice paid in full
 */
export function linkState({ inv, today, signature = null, terms = "", abilities = {}, paidOnDoc = 0, balanceDue = "", invoiceExists = false }) {
  const isQuote = inv?.kind === "quote";
  const totals = docTotals(inv);
  const out = {
    isQuote,
    phase: "view",
    total: round2(totals.total),
    deposit: 0,
    depositDue: 0,
    balance: 0,
    fingerprint: "",
    signatureValid: false,
    needsResign: false,
    paid: round2(Number(paidOnDoc) || 0),
    balanceDue: "",
    canPayBalance: false,
  };

  if (!isQuote) {
    const balance = round2(Math.max(0, totals.total - (Number(paidOnDoc) || 0)));
    out.balance = balance;
    if (inv.status === "paid" || (balance <= 0.004 && totals.total > 0 && (Number(paidOnDoc) || 0) > 0)) out.phase = "paid";
    else if (["sent", "partial"].includes(inv.status) && balance > 0.004 && abilities.cards) out.phase = "pay_balance";
    return out;
  }

  out.deposit = depositFor(inv);
  out.fingerprint = fingerprint(inv, terms);
  out.signatureValid = !!signature && signature.content_hash === out.fingerprint;
  const due = isoDate(inv.due_date);
  const pastValid = !!due && !!today && due < today;
  const depositPaid = (Number(paidOnDoc) || 0) >= out.deposit - 0.004;
  // money already paid on this quote (say, on a version before a change) counts toward the deposit
  out.depositDue = round2(Math.max(0, out.deposit - (Number(paidOnDoc) || 0)));

  switch (inv.status) {
    case "accepted":
      out.phase = "booked";
      // what's left on the booking; once there's an invoice for it, the invoice is where it's paid
      out.balance = round2(Math.max(0, out.total - (Number(paidOnDoc) || 0)));
      out.invoiceExists = !!invoiceExists;
      if (out.balance > 0.004 && !invoiceExists) {
        out.balanceDue = /^\d{4}-\d{2}-\d{2}$/.test(balanceDue || "") ? balanceDue : "";
        out.canPayBalance = !!abilities.cards && out.balance >= 0.5;
      }
      return out;
    case "declined":
    case "void":
      out.phase = "closed";
      return out;
    case "expired":
      out.phase = "expired";
      return out;
    case "sent":
      // signed before, then changed by the studio (which sets it back to sent)
      out.needsResign = !!signature && !out.signatureValid;
      if (pastValid) out.phase = "expired";
      else if (abilities.signing) out.phase = "sign";
      return out;
    case "signed":
      if (!out.signatureValid) {
        // the quote or the booking terms changed after signing
        out.needsResign = true;
        if (pastValid) out.phase = "expired";
        else if (abilities.signing) out.phase = "sign";
        return out;
      }
      if (out.deposit <= 0 || depositPaid) out.phase = "booked";
      else out.phase = abilities.cards ? "pay" : "awaiting";
      return out;
    default:
      return out;
  }
}

/*
 * When a booking's balance is due: an invoice's own due date; for a quote,
 * `balanceDays` before its first event day (no rule or no clear date: none).
 */
export function balanceDueFor(inv, balanceDays) {
  if (inv?.kind === "invoice") return isoDate(inv.due_date) || "";
  if (balanceDays === null || balanceDays === undefined || String(balanceDays).trim() === "") return "";
  const first = firstEventDate(inv?.event_date);
  if (!first) return "";
  const t = new Date(`${first}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - Math.max(0, Math.round(Number(balanceDays) || 0)));
  return t.toISOString().slice(0, 10);
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/*
 * The first date in an event-date line such as "Aug 7 & Aug 8, 2026",
 * "Saturday, August 8, 2026" or "2026-08-07". Empty when there isn't a clear one.
 */
export function firstEventDate(text) {
  const s = String(text || "").trim();
  if (!s) return "";
  const iso = s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) return isoDate(`${iso[1]}-${iso[2]}-${iso[3]}`);
  const year = (s.match(/\b(20\d{2})\b/) || [])[1];
  const md = s.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/i);
  if (!year || !md) return "";
  const m = MONTHS.findIndex((name) => name.startsWith(md[1].toLowerCase().slice(0, 3))) + 1;
  const d = Number(md[2]);
  if (!m || d < 1 || d > 31) return "";
  const out = `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const check = new Date(`${out}T00:00:00Z`);
  return check.getUTCMonth() + 1 === m ? out : "";
}

export function cleanSignerName(name) {
  return String(name || "").replace(/\s+/g, " ").trim().slice(0, 120);
}

export const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]{10,200}$/;
