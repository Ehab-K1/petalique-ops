/*
 * Settings → Payments.
 *   signing: clients can sign quotes from the quote link
 *   cards:   clients can pay deposits and balances by card (needs Stripe keys)
 *   terms:   the booking terms shown above the signature box, in the studio's own words
 */
import { stripeConfig } from "./stripe.js";

export const DEFAULT_PAYMENTS = { signing: false, cards: false, terms: "", termsUpdatedOn: "" };
export const TERMS_MAX = 6000;

export function mergePayments(stored) {
  const s = stored && typeof stored === "object" ? stored : {};
  return {
    signing: !!s.signing,
    cards: !!s.cards,
    terms: String(s.terms || "").slice(0, TERMS_MAX),
    termsUpdatedOn: /^\d{4}-\d{2}-\d{2}$/.test(s.termsUpdatedOn || "") ? s.termsUpdatedOn : "",
  };
}

export async function getPayments(sql) {
  try {
    const r = await sql`SELECT value FROM settings WHERE key = 'payments'`;
    return mergePayments(r[0]?.value);
  } catch {
    return { ...DEFAULT_PAYMENTS };
  }
}

/* What a client can do on a link right now. Card payments need the switch AND working keys. */
export function paymentAbilities(settings) {
  const stripe = stripeConfig();
  return {
    signing: !!settings.signing,
    cards: !!settings.cards && stripe.ready,
    mode: stripe.mode,
  };
}
