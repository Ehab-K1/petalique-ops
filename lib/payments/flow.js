/*
 * Signing and paying from a quote or invoice link, against the database.
 * Money is only ever recorded from Stripe's own word (a signed notification or a
 * session fetched with the secret key), and each Stripe payment is stored once.
 */
import { getBusiness } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { syncInvoicePayment, syncOrderPayment } from "@/lib/sync";
import { convertOpportunity } from "@/lib/crm";
import { createOrderFromDocument } from "@/lib/documents";
import { todayISO } from "@/lib/dates";
import { money } from "@/lib/payments/format.js";
import { getPayments, paymentAbilities } from "./config.js";
import { linkState, termsHash, round2, toCents, balanceDueFor, docTotals } from "./math.js";
import { queueAndSend } from "@/lib/email/outbox.js";
import { syncRentalBookings } from "@/lib/capacity.js";
import { createCheckoutSession, expireCheckoutSession, stripeConfig } from "./stripe.js";

/* who the activity log names when a client acts from a link */
export const ONLINE = { id: null, name: "Client, online" };

export async function loadLink(sql, token) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(String(token || ""))) return null;
  const [inv] = await sql`SELECT * FROM invoices WHERE token = ${token} AND deleted_at IS NULL`;
  return inv || null;
}

export async function latestSignature(sql, invoiceId) {
  const [s] = await sql`SELECT * FROM quote_signatures WHERE invoice_id = ${invoiceId} ORDER BY signed_at DESC, id DESC LIMIT 1`;
  return s || null;
}

/* net money recorded against this document (refunds are negative rows) */
export async function paidOnDocument(sql, invoiceId) {
  const [r] = await sql`SELECT COALESCE(SUM(amount), 0)::numeric AS s FROM payments WHERE invoice_id = ${invoiceId} AND deleted_at IS NULL`;
  return Number(r?.s || 0);
}

/* card payments made through a quote's link, kept even after the payment moves to the invoice */
export async function cardPaidThroughLink(sql, invoiceId) {
  const [r] = await sql`SELECT COALESCE(SUM(amount_cents), 0)::int AS c FROM checkout_sessions WHERE invoice_id = ${invoiceId} AND status = 'paid'`;
  return (r?.c || 0) / 100;
}

/* everything paid on a booked quote: on the quote itself and on the order it booked */
export async function bookingPaid(sql, inv) {
  if (!inv.order_id) return paidOnDocument(sql, inv.id);
  const [r] = await sql`SELECT COALESCE(SUM(amount), 0)::numeric AS s FROM payments
    WHERE deleted_at IS NULL AND (order_id = ${inv.order_id} OR invoice_id = ${inv.id})`;
  return Number(r?.s || 0);
}

/* an invoice already made for the order (then the balance is paid there, not on the quote) */
export async function invoiceForOrder(sql, orderId) {
  if (!orderId) return false;
  const [r] = await sql`SELECT 1 FROM invoices WHERE kind = 'invoice' AND order_id = ${orderId}
    AND deleted_at IS NULL AND status <> 'void' LIMIT 1`;
  return !!r;
}

/* everything the link page and the routes need to agree on */
export async function linkContext(sql, inv) {
  const settings = await getPayments(sql);
  const abilities = paymentAbilities(settings);
  const isQuote = inv.kind === "quote";
  const booked = isQuote && inv.status === "accepted";
  const [signature, paid, invoiceExists] = await Promise.all([
    isQuote ? latestSignature(sql, inv.id) : null,
    booked ? bookingPaid(sql, inv) : paidOnDocument(sql, inv.id),
    booked ? invoiceForOrder(sql, inv.order_id) : false,
  ]);
  const state = linkState({
    inv, today: todayISO(), signature, terms: settings.terms, abilities, paidOnDoc: paid,
    balanceDue: booked ? balanceDueFor(inv, settings.balanceDays) : "", invoiceExists,
  });
  return { settings, abilities, signature, paid, state };
}

/* The client accepted on the link. Returns the new signature row. */
export async function recordSignature(sql, inv, { name, ip, ua, terms, fingerprint, total, deposit }) {
  const [sig] = await sql`INSERT INTO quote_signatures
      (invoice_id, signer_name, signer_ip, signer_ua, sent_to, content_hash, terms_text, terms_hash, total, deposit)
    VALUES (${inv.id}, ${name}, ${String(ip || "").slice(0, 64)}, ${String(ua || "").slice(0, 300)},
            ${String(inv.customer_email || inv.customer_phone || "").slice(0, 200)}, ${fingerprint},
            ${String(terms || "")}, ${termsHash(terms)}, ${round2(total)}, ${round2(deposit)})
    RETURNING *`;
  await sql`UPDATE invoices SET status = 'signed', change_request = '', change_request_at = NULL
    WHERE id = ${inv.id} AND status IN ('sent','signed')`;
  await syncRentalBookings(sql, inv.id); // signed: its rented pieces are booked
  await logActivity(sql, ONLINE, "signed", "invoice", inv.id,
    `${name} signed ${inv.number} on the quote link`, { signature_id: sig.id });
  return sig;
}

/*
 * The deposit is paid or there was none: the quote is accepted and the order is
 * on the board. A quote from a sales deal books through the deal, so the deal is
 * marked won and there is still only one order.
 */
export async function bookQuote(sql, quoteId) {
  let [q] = await sql`SELECT * FROM invoices WHERE id = ${quoteId}`;
  if (!q || q.kind !== "quote") return null;
  let orderId = q.order_id;
  if (q.opportunity_id && !orderId) {
    try {
      const r = await convertOpportunity(sql, ONLINE, q.opportunity_id, { quoteId: q.id });
      orderId = r.orderId;
    } catch (err) {
      console.error("booking through the deal failed; booking the quote directly", err);
    }
  }
  await sql`UPDATE invoices SET status = 'accepted' WHERE id = ${q.id} AND status IN ('draft','sent','signed','expired')`;
  await syncRentalBookings(sql, q.id);
  [q] = await sql`SELECT * FROM invoices WHERE id = ${quoteId}`;
  if (!orderId) orderId = q.order_id;
  if (!orderId) orderId = await createOrderFromDocument(sql, ONLINE, q, { status: "confirmed" });
  await sql`UPDATE invoices SET order_id = ${orderId} WHERE id = ${q.id} AND order_id IS NULL`;
  await sql`UPDATE payments SET order_id = ${orderId} WHERE invoice_id = ${q.id} AND order_id IS NULL`;
  if (globalThis.__pfSchemaReady8) {
    await sql`UPDATE rental_bookings SET order_id = ${orderId}, updated_at = now() WHERE invoice_id = ${q.id} AND order_id IS NULL`;
  }
  await syncOrderPayment(sql, orderId);
  return orderId;
}

const appOrigin = (fallback) => {
  const env = String(process.env.APP_URL || "").trim().replace(/\/+$/, "");
  return /^https?:\/\//.test(env) ? env : fallback;
};

/*
 * Open (or reuse) a Stripe checkout for this document. An open checkout for the
 * same amount is reused, so two taps don't make two payable pages; checkouts for
 * an amount that is no longer right are closed first.
 */
export async function startCheckout(sql, inv, { purpose, amount, signatureId = null, origin }) {
  const cents = toCents(amount);
  if (cents < 50) throw Object.assign(new Error("The amount is too small to pay by card."), { status: 400 });
  const stripe = stripeConfig();
  const live = stripe.mode === "live";

  const [reuse] = await sql`SELECT id, url FROM checkout_sessions
    WHERE invoice_id = ${inv.id} AND purpose = ${purpose} AND status = 'open' AND amount_cents = ${cents}
      AND livemode = ${live} AND url <> '' AND created_at > now() - interval '20 hours'
    ORDER BY created_at DESC LIMIT 1`;
  if (reuse) return { url: reuse.url, id: reuse.id, reused: true };

  const stale = await sql`SELECT id FROM checkout_sessions WHERE invoice_id = ${inv.id} AND purpose = ${purpose} AND status = 'open'`;
  for (const s of stale) {
    try { await expireCheckoutSession(s.id); } catch { /* already closed or expired at Stripe */ }
    await sql`UPDATE checkout_sessions SET status = 'expired' WHERE id = ${s.id} AND status = 'open'`;
  }

  const business = await getBusiness(sql);
  const base = appOrigin(origin);
  const what = purpose === "deposit" ? `Deposit for ${inv.number}` : `Balance of ${inv.number}`;
  const params = {
    mode: "payment",
    payment_method_types: ["card"],
    line_items: [{
      quantity: 1,
      price_data: {
        currency: "cad",
        unit_amount: cents,
        product_data: {
          name: what,
          description: [business.name, inv.event_date ? `Event: ${inv.event_date}` : ""].filter(Boolean).join(" · ").slice(0, 300) || undefined,
        },
      },
    }],
    success_url: `${base}/i/${inv.token}?paid={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/i/${inv.token}?cancelled=1`,
    client_reference_id: String(inv.id),
    customer_email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inv.customer_email || "") ? inv.customer_email : undefined,
    metadata: { invoice_id: String(inv.id), number: inv.number, purpose },
    payment_intent_data: {
      description: `${what} · ${business.name}`.slice(0, 300),
      metadata: { invoice_id: String(inv.id), number: inv.number, purpose },
    },
  };
  const hour = Math.floor(Date.now() / 3600000);
  const session = await createCheckoutSession(params, {
    idempotencyKey: `pf-${inv.id}-${purpose}-${cents}-${signatureId || 0}-${hour}-${termsHash(base).slice(0, 8)}`,
  });
  await sql`INSERT INTO checkout_sessions (id, invoice_id, purpose, amount_cents, currency, status, livemode, url, signature_id, expires_at)
    VALUES (${session.id}, ${inv.id}, ${purpose}, ${cents}, 'cad', 'open', ${!!session.livemode}, ${session.url || ""},
            ${signatureId}, ${session.expires_at ? new Date(session.expires_at * 1000).toISOString() : null})
    ON CONFLICT (id) DO NOTHING`;
  return { url: session.url, id: session.id, reused: false };
}

/*
 * A checkout came back paid (from Stripe's notification, or fetched when the
 * client lands back on the link). Records the payment once and books the quote.
 */
export async function settleCheckout(sql, session) {
  if (!session?.id) return { ignored: "no session" };
  const [row] = await sql`SELECT * FROM checkout_sessions WHERE id = ${session.id}`;
  if (!row) return { ignored: "not one of ours" };
  if (session.payment_status !== "paid") return { pending: true };

  const [inv] = await sql`SELECT * FROM invoices WHERE id = ${row.invoice_id}`;
  if (!inv) return { ignored: "document gone" };
  const intent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id || "";
  const ref = intent || session.id;
  const amount = round2((Number(session.amount_total ?? row.amount_cents) || 0) / 100);
  const live = !!session.livemode;
  const what = row.purpose === "deposit" ? "deposit" : "balance";

  // was this deposit already covered by an earlier payment? (two checkouts paid)
  const before = row.purpose === "deposit" ? await cardPaidThroughLink(sql, inv.id) : 0;

  const inserted = await sql`INSERT INTO payments
      (order_id, invoice_id, customer_id, customer_name, amount, method, paid_date, reference, notes, provider, provider_ref, livemode)
    VALUES (${inv.order_id}, ${inv.id}, ${inv.customer_id}, ${inv.customer_name}, ${amount}, 'card', ${todayISO()},
            ${`Card ${what} via Stripe${live ? "" : " (test)"}`.slice(0, 120)},
            ${live ? "Paid on the link." : "Test payment from Stripe test mode. No real money moved; delete it when you're done testing."},
            'stripe', ${ref}, ${live})
    ON CONFLICT (provider, provider_ref) WHERE provider_ref <> '' DO NOTHING
    RETURNING id`;
  await sql`UPDATE checkout_sessions SET status = 'paid', completed_at = COALESCE(completed_at, now()), payment_intent = ${intent}
    WHERE id = ${session.id}`;
  if (!inserted[0]) return { duplicate: true, invoiceId: inv.id };

  let orderId = inv.order_id;
  // A checkout opened before the studio changed the quote: the money is real and is recorded,
  // but the changed quote isn't booked until the client has signed the new version.
  const changedSince = row.purpose === "deposit" && inv.kind === "quote" && inv.status === "sent";
  if (row.purpose === "deposit" && inv.kind === "quote" && !changedSince) {
    orderId = await bookQuote(sql, inv.id);
  } else {
    await syncInvoicePayment(sql, inv.id);
  }
  if (orderId) {
    await sql`UPDATE payments SET order_id = ${orderId} WHERE id = ${inserted[0].id} AND order_id IS NULL`;
    await syncOrderPayment(sql, orderId);
  }
  await logActivity(sql, ONLINE, "payment", "invoice", inv.id,
    `${inv.customer_name} paid the ${money(amount)} ${what} on ${inv.number} by card${live ? "" : " (Stripe test mode)"}`,
    { payment_id: inserted[0].id, session: session.id, order_id: orderId || null });
  if (changedSince) {
    await logActivity(sql, ONLINE, "payment", "invoice", inv.id,
      `${inv.number}'s deposit was paid on the version before your last change. It isn't booked yet: the client signs the new version, or you accept it by hand.`,
      { session: session.id });
  }
  if (row.purpose === "deposit" && before > 0) {
    await logActivity(sql, ONLINE, "payment", "invoice", inv.id,
      `${inv.number}'s deposit was paid twice by card. Refund one of the two payments in Stripe.`, { session: session.id });
  }
  if (row.purpose === "balance") {
    const paidNow = inv.kind === "quote" ? await bookingPaid(sql, { ...inv, order_id: orderId || inv.order_id }) : await paidOnDocument(sql, inv.id);
    const over = round2(paidNow - docTotals(inv).total);
    if (over >= 0.5) {
      await logActivity(sql, ONLINE, "payment", "invoice", inv.id,
        `${inv.number} is now paid ${money(over)} more than its total. Refund the extra in Stripe.`, { session: session.id });
    }
  }

  // the client hears back: booked for a deposit that booked the quote, a receipt for anything else
  const to = inv.customer_email;
  if (row.purpose === "deposit" && inv.kind === "quote" && !changedSince) {
    await queueAndSend(sql, { kind: "booked", to, toName: inv.customer_name, customerId: inv.customer_id, invoiceId: inv.id, dedupeKey: `booked:${inv.id}` });
  } else {
    await queueAndSend(sql, {
      kind: "receipt", to, toName: inv.customer_name, customerId: inv.customer_id, invoiceId: inv.id,
      dedupeKey: `receipt:${inserted[0].id}`, payload: { amount, paid_date: todayISO() },
    });
  }
  return { recorded: true, invoiceId: inv.id, orderId: orderId || null, paymentId: inserted[0].id };
}

/*
 * Stripe reports the running total refunded on a charge. The app records the
 * difference as a negative payment, keyed on that total so a repeat does nothing.
 */
export async function recordRefund(sql, charge) {
  const intent = typeof charge?.payment_intent === "string" ? charge.payment_intent : charge?.payment_intent?.id || "";
  if (!intent) return { ignored: "no payment" };
  const [orig] = await sql`SELECT * FROM payments WHERE provider = 'stripe' AND provider_ref = ${intent} LIMIT 1`;
  if (!orig) return { ignored: "not one of ours" };
  const refundedTotal = round2((Number(charge.amount_refunded) || 0) / 100);
  const [r] = await sql`SELECT COALESCE(SUM(-amount), 0)::numeric AS s FROM payments
    WHERE provider = 'stripe' AND provider_ref LIKE ${`refund:${intent}:%`} AND deleted_at IS NULL`;
  const delta = round2(refundedTotal - Number(r?.s || 0));
  if (delta <= 0) return { duplicate: true };
  const inserted = await sql`INSERT INTO payments
      (order_id, invoice_id, customer_id, customer_name, amount, method, paid_date, reference, notes, provider, provider_ref, livemode)
    VALUES (${orig.order_id}, ${orig.invoice_id}, ${orig.customer_id}, ${orig.customer_name}, ${-delta}, 'card', ${todayISO()},
            ${"Card refund via Stripe" + (orig.livemode ? "" : " (test)")}, ${"Refunded in Stripe."},
            'stripe', ${`refund:${intent}:${charge.amount_refunded}`}, ${orig.livemode})
    ON CONFLICT (provider, provider_ref) WHERE provider_ref <> '' DO NOTHING
    RETURNING id`;
  if (!inserted[0]) return { duplicate: true };
  if (orig.invoice_id) await syncInvoicePayment(sql, orig.invoice_id);
  if (orig.order_id) await syncOrderPayment(sql, orig.order_id);
  await logActivity(sql, ONLINE, "payment", "invoice", orig.invoice_id,
    `${money(delta)} refunded to ${orig.customer_name} by card`, { payment_id: inserted[0].id });
  return { recorded: true, amount: delta };
}

/* Close any card page still open for this document, e.g. after the studio changes the quote. */
export async function closeOpenCheckouts(sql, invoiceId) {
  let open = [];
  try {
    open = await sql`SELECT id FROM checkout_sessions WHERE invoice_id = ${invoiceId} AND status = 'open'`;
  } catch { return 0; }
  for (const s of open) {
    if (stripeConfig().ready) {
      try { await expireCheckoutSession(s.id); } catch { /* already completed or expired at Stripe */ }
    }
    await sql`UPDATE checkout_sessions SET status = 'expired' WHERE id = ${s.id} AND status = 'open'`;
  }
  return open.length;
}

export async function markCheckoutExpired(sql, session) {
  if (!session?.id) return;
  await sql`UPDATE checkout_sessions SET status = 'expired' WHERE id = ${session.id} AND status = 'open'`;
}
