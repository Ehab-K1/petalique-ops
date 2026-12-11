import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import Stripe from "stripe";
import { formEncode, verifyWebhook, signPayload, stripeConfig } from "../lib/payments/stripe.js";
import {
  docTotals, depositFor, toCents, round2, fingerprint, termsHash, linkState, firstEventDate, cleanSignerName, SESSION_ID,
} from "../lib/payments/math.js";
import { mergePayments, paymentAbilities } from "../lib/payments/config.js";
import { money } from "../lib/payments/format.js";

const SECRET = "whsec_test_" + "a".repeat(32);
const body = JSON.stringify({ id: "evt_1", type: "checkout.session.completed", livemode: false, data: { object: { id: "cs_test_x" } } });
const now = Math.floor(Date.now() / 1000);

test("Stripe parameters are form-encoded with bracketed keys", () => {
  const p = formEncode({
    mode: "payment",
    payment_method_types: ["card"],
    line_items: [{ quantity: 1, price_data: { currency: "cad", unit_amount: 45000, product_data: { name: "Deposit for QUO-1" } } }],
    metadata: { invoice_id: "7" },
    skipped: undefined,
  });
  assert.equal(p.get("mode"), "payment");
  assert.equal(p.get("payment_method_types[0]"), "card");
  assert.equal(p.get("line_items[0][price_data][unit_amount]"), "45000");
  assert.equal(p.get("line_items[0][price_data][product_data][name]"), "Deposit for QUO-1");
  assert.equal(p.get("metadata[invoice_id]"), "7");
  assert.equal(p.has("skipped"), false);
});

test("a correctly signed notification is accepted", () => {
  const ev = verifyWebhook(body, signPayload(body, SECRET, now), SECRET, { nowSec: now });
  assert.equal(ev.id, "evt_1");
});

test("our signature check agrees with Stripe's own library, both ways", async () => {
  const stripe = new Stripe("sk_test_unused");
  const header = stripe.webhooks.generateTestHeaderString({ payload: body, secret: SECRET });
  assert.equal(verifyWebhook(body, header, SECRET).type, "checkout.session.completed");
  const ours = signPayload(body, SECRET);
  assert.equal(stripe.webhooks.constructEvent(body, ours, SECRET).id, "evt_1");
});

test("forged, altered, replayed and malformed notifications are refused", () => {
  const good = signPayload(body, SECRET, now);
  assert.throws(() => verifyWebhook(body, signPayload(body, "whsec_other", now), SECRET, { nowSec: now }), /doesn't match/);
  assert.throws(() => verifyWebhook(body.replace("evt_1", "evt_2"), good, SECRET, { nowSec: now }), /doesn't match/);
  assert.throws(() => verifyWebhook(body, good, SECRET, { nowSec: now + 301 }), /too old/);
  assert.throws(() => verifyWebhook(body, "v1=abc", SECRET, { nowSec: now }), /Malformed/);
  assert.throws(() => verifyWebhook(body, "", SECRET, { nowSec: now }), /Missing/);
  assert.throws(() => verifyWebhook(body, good, "", { nowSec: now }), /isn't set/);
  // one of several v1 values matching is enough (Stripe sends two while a secret is being rolled)
  const v1 = good.split("v1=")[1];
  assert.equal(verifyWebhook(body, `t=${now},v1=${"0".repeat(64)},v1=${v1}`, SECRET, { nowSec: now }).id, "evt_1");
});

test("Stripe mode follows the key", () => {
  const keep = { ...process.env };
  try {
    process.env.STRIPE_SECRET_KEY = "sk_live_123"; assert.equal(stripeConfig().mode, "live");
    process.env.STRIPE_SECRET_KEY = "rk_test_123"; assert.equal(stripeConfig().mode, "test");
    process.env.STRIPE_SECRET_KEY = "pk_test_123"; assert.equal(stripeConfig().mode, "unknown"); assert.equal(stripeConfig().ready, false);
    delete process.env.STRIPE_SECRET_KEY; assert.equal(stripeConfig().mode, "off");
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_x"; assert.equal(stripeConfig().hasWebhookSecret, true);
  } finally {
    process.env = keep;
  }
});

const quote = (over = {}) => ({
  kind: "quote", number: "QUO-2026-010", status: "sent", deposit_pct: 30, tax_rate: 13, discount: 0,
  items: [
    { section: "Mehndi", name: "Marigold garlands", detail: "", qty: 10, price: 45 },
    { section: "Wedding day", name: "Mandap florals", detail: "Roses and orchids", qty: 1, price: 1800 },
  ],
  event_date: "Aug 7 & Aug 8, 2026", notes: "Deposit holds the date", due_date: "2026-12-31",
  customer_email: "maya@example.com", customer_phone: "905-555-0100",
  ...over,
});

test("deposit and cents are worked out from the saved quote", () => {
  const q = quote();
  assert.equal(round2(docTotals(q).total), 2542.5); // (450 + 1800) × 1.13
  assert.equal(depositFor(q), 762.75);
  assert.equal(toCents(depositFor(q)), 76275);
  assert.equal(toCents(0.1 + 0.2), 30);
  assert.equal(depositFor(quote({ deposit_pct: 0 })), 0);
  assert.equal(depositFor(quote({ deposit_pct: 150 })), round2(docTotals(q).total));
});

test("the fingerprint changes with what was agreed, not with contact details or the valid-until date", () => {
  const q = quote();
  const f = fingerprint(q, "Deposit is non-refundable.");
  assert.equal(f, fingerprint({ ...q, customer_phone: "416-555-0199", customer_email: "", due_date: "2027-01-31" }, "Deposit is non-refundable."));
  assert.notEqual(f, fingerprint(q, "Deposit is refundable."));
  assert.notEqual(f, fingerprint({ ...q, deposit_pct: 50 }, "Deposit is non-refundable."));
  assert.notEqual(f, fingerprint({ ...q, items: [{ ...q.items[0], qty: 11 }, q.items[1]] }, "Deposit is non-refundable."));
  assert.notEqual(f, fingerprint({ ...q, event_date: "Aug 8, 2026" }, "Deposit is non-refundable."));
  assert.equal(termsHash("  x "), termsHash("x"));
});

const on = { signing: true, cards: true };
const today = "2026-12-09";

test("a sent quote can be signed only while it's valid and signing is on", () => {
  assert.equal(linkState({ inv: quote(), today, abilities: on }).phase, "sign");
  assert.equal(linkState({ inv: quote(), today, abilities: { signing: false } }).phase, "view");
  assert.equal(linkState({ inv: quote({ due_date: "2026-12-01" }), today, abilities: on }).phase, "expired");
  assert.equal(linkState({ inv: quote({ status: "draft" }), today, abilities: on }).phase, "view");
  assert.equal(linkState({ inv: quote({ status: "declined" }), today, abilities: on }).phase, "closed");
  assert.equal(linkState({ inv: quote({ status: "accepted" }), today, abilities: on }).phase, "booked");
});

test("a signed quote asks for the deposit, or to sign again once it has changed", () => {
  const q = quote({ status: "signed" });
  const sig = { content_hash: fingerprint(q, "T") };
  assert.equal(linkState({ inv: q, today, signature: sig, terms: "T", abilities: on }).phase, "pay");
  assert.equal(linkState({ inv: q, today, signature: sig, terms: "T", abilities: { signing: true, cards: false } }).phase, "awaiting");
  assert.equal(linkState({ inv: q, today, signature: sig, terms: "T", abilities: on, paidOnDoc: 762.75 }).phase, "booked");
  const changed = linkState({ inv: { ...q, deposit_pct: 50 }, today, signature: sig, terms: "T", abilities: on });
  assert.equal(changed.phase, "sign");
  assert.equal(changed.needsResign, true);
  // the studio's edit sets the quote back to sent; the old signature still marks it as a re-sign
  const reset = linkState({ inv: { ...q, status: "sent", deposit_pct: 50 }, today, signature: sig, terms: "T", abilities: on });
  assert.equal(reset.phase, "sign");
  assert.equal(reset.needsResign, true);
  assert.equal(linkState({ inv: quote(), today, abilities: on }).needsResign, false);
  // new booking terms also need a new signature
  assert.equal(linkState({ inv: q, today, signature: sig, terms: "T2", abilities: on }).needsResign, true);
  // part paid on an earlier version: only the rest is asked for
  const part = linkState({ inv: q, today, signature: sig, terms: "T", abilities: on, paidOnDoc: 500 });
  assert.equal(part.phase, "pay");
  assert.equal(part.depositDue, 262.75);
  // a quote with no deposit is booked once signed
  const free = quote({ status: "signed", deposit_pct: 0 });
  assert.equal(linkState({ inv: free, today, signature: { content_hash: fingerprint(free, "") }, abilities: on }).phase, "booked");
});

test("an invoice offers its balance by card", () => {
  const inv = { ...quote({ kind: "invoice", status: "sent", deposit_pct: 0 }) };
  const s = linkState({ inv, today, abilities: on, paidOnDoc: 762.75 });
  assert.equal(s.phase, "pay_balance");
  assert.equal(s.balance, 1779.75);
  assert.equal(linkState({ inv, today, abilities: { cards: false } }).phase, "view");
  assert.equal(linkState({ inv: { ...inv, status: "draft" }, today, abilities: on }).phase, "view");
  assert.equal(linkState({ inv: { ...inv, status: "partial" }, today, abilities: on, paidOnDoc: 2542.5 }).phase, "paid");
});

test("the first date in an event-date line becomes the order date", () => {
  assert.equal(firstEventDate("Aug 7 & Aug 8, 2026"), "2026-08-07");
  assert.equal(firstEventDate("Saturday, August 8, 2026"), "2026-08-08");
  assert.equal(firstEventDate("Sept 21st, 2026"), "2026-09-21");
  assert.equal(firstEventDate("2026-10-03"), "2026-10-03");
  assert.equal(firstEventDate("Feb 30, 2027"), "");
  assert.equal(firstEventDate("next summer"), "");
  assert.equal(firstEventDate(""), "");
});

test("payment settings and abilities", () => {
  assert.deepEqual(mergePayments(null), { signing: false, cards: false, terms: "", termsUpdatedOn: "", balanceDays: null });
  assert.equal(mergePayments({ terms: "x".repeat(7000) }).terms.length, 6000);
  const keep = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  assert.equal(paymentAbilities({ signing: true, cards: true }).cards, false, "no key, no cards");
  process.env.STRIPE_SECRET_KEY = "sk_test_x";
  assert.equal(paymentAbilities({ signing: true, cards: true }).cards, true);
  if (keep === undefined) delete process.env.STRIPE_SECRET_KEY; else process.env.STRIPE_SECRET_KEY = keep;
});

test("small helpers", () => {
  assert.equal(cleanSignerName("  Maya   R.  Patel "), "Maya R. Patel");
  assert.equal(money(1234.5), "$1,234.50");
  assert.equal(money(-20), "−$20.00");
  assert.ok(SESSION_ID.test("cs_test_" + crypto.randomBytes(12).toString("hex")));
  assert.ok(!SESSION_ID.test("cs_test_x'; DROP"));
});
