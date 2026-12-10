/*
 * Every client email goes through the outbox: queued once (a key per event, so a
 * repeat does nothing), worded from the record as it stands when it's sent, sent
 * through Resend, and logged on the order or document it's about.
 */
import { after } from "next/server";
import { getBusiness } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { hmac, safeEqual } from "@/lib/security/crypto.js";
import { todayISO, isoDate, shortDate, zonedStart } from "@/lib/dates";
import { money } from "@/lib/payments/format.js";
import { depositFor, docTotals, balanceDueFor, round2 } from "@/lib/payments/math.js";
import { getPayments, paymentAbilities } from "@/lib/payments/config.js";
import { KINDS, mergeEmails, renderEmail, reminderStage, firstName, longDate, sampleVars } from "./templates.js";
import { emailConfig, sendEmail } from "./resend.js";

export const MAILER = { id: null, name: "Email" };
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
export const validEmail = (e) => EMAIL.test(String(e || "").trim());

/* emails that answer something the client or the studio just did go out at once;
   these are scheduled, so they wait for the daytime */
const SCHEDULED = new Set(["balance_before", "balance_due", "balance_after", "review"]);
/* past this, an email is about something too old to mention */
const STALE_HOURS = { delivered: 24, inquiry: 48, review: 72, balance_before: 72, balance_due: 48, balance_after: 72 };
const DEFAULT_STALE_HOURS = 96;

export async function getEmails(sql) {
  try {
    const r = await sql`SELECT value FROM settings WHERE key = 'emails'`;
    return mergeEmails(r[0]?.value);
  } catch {
    return mergeEmails(null);
  }
}

export async function saveEmails(sql, next) {
  const clean = mergeEmails(next);
  await sql`INSERT INTO settings (key, value, updated_at) VALUES ('emails', ${JSON.stringify(clean)}, now())
    ON CONFLICT (key) DO UPDATE SET value = ${JSON.stringify(clean)}, updated_at = now()`;
  return clean;
}

/* the address links in emails point at */
export function publicBase(origin, env = process.env) {
  const app = String(env.APP_URL || "").trim().replace(/\/+$/, "");
  if (/^https?:\/\//.test(app)) return app;
  if (origin && /^https?:\/\/[^/]+$/.test(origin)) return origin;
  if (env.VERCEL_ENV === "production" && env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`;
  if (env.VERCEL_URL) return `https://${env.VERCEL_URL}`;
  return "http://localhost:3000";
}

/* a link that stops review requests and offers for one customer, with nothing stored */
export function unsubscribeToken(customerId) {
  return `${customerId}.${hmac("unsubscribe", String(customerId)).slice(0, 24)}`;
}
export function readUnsubscribeToken(token) {
  const m = String(token || "").match(/^(\d{1,9})\.([A-Za-z0-9_-]{24})$/);
  if (!m) return null;
  return safeEqual(hmac("unsubscribe", m[1]).slice(0, 24), m[2]) ? parseInt(m[1], 10) : null;
}

export function emailReadiness(settings, env = process.env) {
  const cfg = emailConfig(env);
  return { key: cfg.ready, from: !!settings.fromAddress, on: !!settings.enabled, ready: cfg.ready && !!settings.fromAddress && !!settings.enabled };
}

export function willSend(settings, kind) {
  return emailReadiness(settings).ready && !settings.off.includes(kind);
}

/*
 * Put an email in the outbox. Returns its id, or null when emails (or this one)
 * are switched off, there's no address, or the same key was queued before.
 */
export async function queueEmail(sql, { kind, to, toName = "", customerId = null, orderId = null, invoiceId = null, dedupeKey = null, sendAfter = null, payload = {}, createdBy = null, force = false }) {
  if (!globalThis.__pfSchemaReady8 || !KINDS[kind]) return null;
  if (!validEmail(to)) return null;
  if (!force) {
    const settings = await getEmails(sql);
    if (!willSend(settings, kind)) return null;
  }
  const rows = await sql`INSERT INTO email_outbox (kind, dedupe_key, to_email, to_name, customer_id, order_id, invoice_id, payload, send_after, created_by)
    VALUES (${kind}, ${dedupeKey}, ${String(to).trim().toLowerCase()}, ${String(toName || "").slice(0, 120)}, ${customerId}, ${orderId}, ${invoiceId},
            ${JSON.stringify(payload)}, ${sendAfter || new Date().toISOString()}, ${createdBy})
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
    RETURNING id`;
  return rows[0]?.id || null;
}

/* what a client can still pay on a document; a quote counts money on the order it booked */
async function docMoney(sql, inv) {
  const t = docTotals(inv);
  const [p] = inv.kind === "quote" && inv.order_id
    ? await sql`SELECT COALESCE(SUM(amount), 0)::numeric AS s FROM payments WHERE deleted_at IS NULL
        AND (order_id = ${inv.order_id} OR invoice_id = ${inv.id})`
    : await sql`SELECT COALESCE(SUM(amount), 0)::numeric AS s FROM payments WHERE deleted_at IS NULL AND invoice_id = ${inv.id}`;
  const paid = Number(p?.s || 0);
  return { total: t.total, paid, balance: Math.max(0, round2(t.total - paid)) };
}

const whenDone = (ts) => {
  const t = new Date(ts || Date.now());
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
  const time = t.toLocaleTimeString("en-CA", { timeZone: "America/Toronto", hour: "numeric", minute: "2-digit" });
  return day === todayISO() ? `today at ${time}` : `on ${shortDate(day)} at ${time}`;
};

/* The placeholders for one queued email, from the records as they are now. */
async function varsFor(sql, row, ctx) {
  const { settings, base, payments, abilities } = ctx;
  const p = row.payload || {};
  if (p.test) return { vars: sampleVars(row.kind, base, settings), customerId: null, entity: null };
  if (row.invoice_id) {
    const [inv] = await sql`SELECT * FROM invoices WHERE id = ${row.invoice_id}`;
    if (!inv || inv.deleted_at) return { skip: "The document was deleted." };
    const m = await docMoney(sql, inv);
    const event = String(inv.event_date || "").trim();
    const due = balanceDueFor(inv, payments.balanceDays);
    const v = {
      first_name: firstName(inv.customer_name),
      number: inv.number,
      link: `${base}/i/${inv.token}`,
      total: money(m.total),
      balance: money(m.balance),
      deposit: money(depositFor(inv)),
      for_event: event ? ` for ${event}` : "",
      for_event_short: event ? ` for ${event}` : "",
      event_short: event || inv.number,
      due_date: due ? longDate(due) : "",
      due_line: inv.kind === "invoice" && inv.due_date ? `, due ${longDate(inv.due_date)}` : "",
    };
    if (row.kind === "quote_sent") {
      if (["accepted", "declined", "void"].includes(inv.status)) return { skip: "The quote was closed before it went out." };
      const dep = depositFor(inv);
      v.sign_line = abilities.signing
        ? (dep > 0 && abilities.cards ? `If it looks right, sign it on that page and pay the ${money(dep)} deposit to hold your date.` : "If it looks right, you can sign it on that page.")
        : "";
    }
    if (row.kind === "invoice_sent") {
      if (inv.status === "void") return { skip: "The invoice was voided." };
      v.pay_line = abilities.cards && m.balance > 0 ? "You can pay it by card on that page." : "";
    }
    if (row.kind === "booked") {
      const [dep] = inv.order_id
        ? await sql`SELECT amount, paid_date FROM payments WHERE deleted_at IS NULL AND amount > 0
            AND (invoice_id = ${inv.id} OR order_id = ${inv.order_id}) ORDER BY id DESC LIMIT 1`
        : await sql`SELECT amount, paid_date FROM payments WHERE deleted_at IS NULL AND amount > 0
            AND invoice_id = ${inv.id} ORDER BY id DESC LIMIT 1`;
      v.paid_line = dep ? `We received your ${money(dep.amount)} deposit on ${shortDate(dep.paid_date)}.` : "";
      v.balance_line = m.balance > 0
        ? (due ? `The balance of ${money(m.balance)} is due by ${longDate(due)}. We'll send a reminder before then.` : `The balance of ${money(m.balance)} is paid closer to the date.`)
        : "";
    }
    if (row.kind === "receipt") {
      v.amount = money(p.amount || 0);
      v.paid_date = shortDate(p.paid_date || todayISO());
      v.remaining_line = m.balance > 0 ? `${money(m.balance)} is left to pay.` : "That's everything: nothing more to pay.";
    }
    let button = "";
    if (row.kind.startsWith("balance_")) {
      if (m.balance <= 0.004) return { skip: "Paid since it was queued." };
      if (["declined", "void", "expired", "paid"].includes(inv.status)) return { skip: "The document is closed." };
      // without card payments the link can't take the money, so the button doesn't promise it
      if (!abilities.cards) button = inv.kind === "invoice" ? "Your invoice" : "Your booking";
    }
    return { vars: v, customerId: inv.customer_id, entity: ["invoice", inv.id], button };
  }
  if (row.order_id) {
    const [o] = await sql`SELECT * FROM orders WHERE id = ${row.order_id}`;
    if (!o || o.deleted_at) return { skip: "The order was deleted." };
    const v = {
      first_name: firstName(o.customer_name),
      items: String(o.product_types || o.items_desc || "flowers").replace(/\s+/g, " ").slice(0, 300),
      for_date: o.delivery_date ? ` for ${longDate(o.delivery_date)}` : "",
      to_recipient: o.recipient_name && o.recipient_name !== o.customer_name ? ` for ${o.recipient_name}` : "",
      delivered_when: whenDone(o.fulfilled_at),
      review_link: settings.reviewUrl,
      photo_line: "",
    };
    if (row.kind === "delivered") {
      if (o.status !== "delivered") return { skip: "No longer marked delivered." };
      try {
        const [ph] = await sql`SELECT token FROM media WHERE entity = 'order' AND entity_id = ${o.id} AND kind = 'delivery'
          AND token IS NOT NULL AND deleted_at IS NULL ORDER BY id DESC LIMIT 1`;
        if (ph?.token) v.photo_line = `\n\nHere's the photo taken at the door:\n\n${base}/p/${ph.token}`;
      } catch { /* photos arrive with v5 */ }
    }
    if (row.kind === "review") {
      if (!settings.reviewUrl) return { skip: "No review link in Settings → Emails." };
      if (o.status === "cancelled") return { skip: "The order was cancelled." };
      if (o.customer_id) {
        const [c] = await sql`SELECT consent_type FROM customers WHERE id = ${o.customer_id}`;
        if (c?.consent_type === "unsubscribed") return { skip: "The customer asked not to get these." };
      }
      const [recent] = await sql`SELECT id FROM email_outbox WHERE kind = 'review' AND status = 'sent' AND to_email = ${row.to_email}
        AND sent_at > now() - interval '180 days' AND id <> ${row.id} LIMIT 1`;
      if (recent) return { skip: "Asked for a review in the last six months." };
    }
    return { vars: v, customerId: o.customer_id, entity: ["order", o.id] };
  }
  return { vars: { first_name: firstName(row.to_name), ...p }, customerId: row.customer_id, entity: null };
}

/* the hour in Toronto, for keeping scheduled emails to the daytime */
export function torontoHour(now = new Date()) {
  return Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", hour: "numeric", hourCycle: "h23" }).format(now));
}
export const isDaytime = (now = new Date()) => { const h = torontoHour(now); return h >= 8 && h < 20; };

/*
 * Send what's due, oldest first, within the daily limit. `ids` sends just those
 * (right after an event); without it, everything due. Safe to run from two places
 * at once: each row is claimed before it's sent.
 */
export async function processOutbox(sql, { ids = null, limit = 25, origin = "", now = new Date() } = {}) {
  const out = { sent: 0, failed: 0, skipped: 0, held: 0, errors: [] };
  if (!globalThis.__pfSchemaReady8) return out;
  const settings = await getEmails(sql);
  const cfg = emailConfig();

  // a scheduled email that sat too long is about something that's passed
  for (const [kind, h] of Object.entries(STALE_HOURS)) {
    await sql`UPDATE email_outbox SET status = 'skipped', error = 'Too late to send.'
      WHERE status = 'queued' AND kind = ${kind} AND send_after < now() - make_interval(hours => ${h})`;
  }
  await sql`UPDATE email_outbox SET status = 'skipped', error = 'Too late to send.'
    WHERE status = 'queued' AND kind <> ALL(${Object.keys(STALE_HOURS)}::text[]) AND send_after < now() - make_interval(hours => ${DEFAULT_STALE_HOURS})`;
  // claimed by a send that never finished (the function was stopped): try again
  await sql`UPDATE email_outbox SET status = CASE WHEN attempts < 4 THEN 'queued' ELSE 'failed' END,
      error = CASE WHEN attempts < 4 THEN error ELSE 'The send was cut off four times.' END
    WHERE status = 'sending' AND claimed_at < now() - interval '10 minutes'`;

  const [{ n: sentToday }] = await sql`SELECT COUNT(*)::int AS n FROM email_outbox WHERE status = 'sent' AND sent_at >= ${zonedStart(todayISO())}`;
  const want = Math.min(limit, Math.max(0, settings.dailyLimit - sentToday));
  if (want <= 0) {
    if (ids?.length) await sql`UPDATE email_outbox SET error = 'Waiting: today''s email limit is reached.' WHERE id = ANY(${ids}::int[]) AND status = 'queued'`;
    out.held = 1;
    return out;
  }
  const daytime = isDaytime(now);
  const scheduled = [...SCHEDULED];
  const claimed = ids && ids.length
    ? await sql`UPDATE email_outbox SET status = 'sending', attempts = attempts + 1, claimed_at = now()
        WHERE id IN (SELECT id FROM email_outbox WHERE id = ANY(${ids}::int[]) AND status = 'queued' AND send_after <= now()
                     ORDER BY id LIMIT ${want} FOR UPDATE SKIP LOCKED)
        RETURNING *`
    : await sql`UPDATE email_outbox SET status = 'sending', attempts = attempts + 1, claimed_at = now()
        WHERE id IN (SELECT id FROM email_outbox WHERE status = 'queued' AND send_after <= now() AND attempts < 4
                       AND (${daytime} OR kind <> ALL(${scheduled}::text[]))
                     ORDER BY id LIMIT ${want} FOR UPDATE SKIP LOCKED)
        RETURNING *`;
  if (!claimed.length) return out;

  const payments = await getPayments(sql);
  const ctx = { settings, base: publicBase(origin), payments, abilities: paymentAbilities(payments), business: await getBusiness(sql) };
  for (const row of claimed) {
    const mark = (status, error = "") => sql`UPDATE email_outbox SET status = ${status}, error = ${String(error).slice(0, 300)} WHERE id = ${row.id}`;
    try {
      if (!row.payload?.test && (!settings.enabled || settings.off.includes(row.kind))) { await mark("skipped", "Switched off in Settings → Emails."); out.skipped++; continue; }
      if (!cfg.ready || !settings.fromAddress) {
        await mark("queued", "Waiting for the email settings.");
        await sql`UPDATE email_outbox SET attempts = GREATEST(0, attempts - 1) WHERE id = ${row.id}`;
        out.held++; continue;
      }
      const r = await varsFor(sql, row, ctx);
      if (r.skip) { await mark("skipped", r.skip); out.skipped++; continue; }
      const unsub = row.kind === "review" && r.customerId ? `${ctx.base}/u/${unsubscribeToken(r.customerId)}` : "";
      const mail = renderEmail({ kind: row.kind, settings, vars: r.vars, business: ctx.business, unsubscribeUrl: unsub, button: r.button });
      const subject = row.payload?.test ? `[Test] ${mail.subject}` : mail.subject;
      const fromName = (settings.fromName || ctx.business.name || "").replace(/[<>"\r\n]/g, "").trim();
      const from = fromName ? `${fromName} <${settings.fromAddress}>` : settings.fromAddress;
      const headers = unsub ? { "List-Unsubscribe": `<${ctx.base}/api/public/unsubscribe/${unsubscribeToken(r.customerId)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : undefined;
      const sent = await sendEmail({
        from, to: row.to_email, subject, html: mail.html, text: mail.text,
        replyTo: settings.replyTo || (validEmail(ctx.business.email) ? ctx.business.email : undefined), headers, idempotencyKey: `pf-email-${row.id}`,
      });
      await sql`UPDATE email_outbox SET status = 'sent', sent_at = now(), provider_id = ${sent.id}, subject = ${subject}, error = ''
        WHERE id = ${row.id}`;
      out.sent++;
      // the studio's own Email button logs it under their name
      if (r.entity && !row.created_by) {
        await logActivity(sql, MAILER, "emailed", r.entity[0], r.entity[1],
          `sent “${KINDS[row.kind].label}” to ${row.to_email}`, { email_id: row.id, kind: row.kind });
      }
    } catch (err) {
      const retry = !!err?.retry && row.attempts < 4;
      await mark(retry ? "queued" : "failed", err?.message || err);
      if (retry) await sql`UPDATE email_outbox SET send_after = now() + interval '15 minutes' WHERE id = ${row.id}`;
      out.failed++;
      out.errors.push(String(err?.message || err));
      console.error("email send failed", row.id, row.kind, err?.message || err);
    }
  }
  return out;
}

/*
 * Queue an email and send it once this request has answered (`wait` sends it
 * before, for the studio's own Email button). Errors never reach the caller:
 * the money or the order matters more than the email about it.
 */
export async function queueAndSend(sql, opts, { origin = "", wait = false } = {}) {
  try {
    const id = await queueEmail(sql, opts);
    if (!id || opts.sendAfter) return { id, queued: !!id };
    if (wait) {
      const r = await processOutbox(sql, { ids: [id], origin });
      return { id, queued: true, ...r };
    }
    const run = () => processOutbox(sql, { ids: [id], origin }).catch((e) => console.error("email send", e));
    try { after(run); } catch { await run(); }
    return { id, queued: true };
  } catch (err) {
    console.error("email queue failed", opts?.kind, err);
    return { id: null, error: String(err?.message || err) };
  }
}

/*
 * Balance reminders for today: bookings (accepted quotes without an invoice yet) and
 * open invoices with money owing and an email address. Each stage goes once.
 */
export async function queueBalanceReminders(sql, today = todayISO()) {
  if (!globalThis.__pfSchemaReady8) return 0;
  const settings = await getEmails(sql);
  if (!emailReadiness(settings).ready) return 0;
  const payments = await getPayments(sql);
  const docs = await sql`SELECT * FROM invoices i WHERE i.deleted_at IS NULL AND COALESCE(i.customer_email, '') <> ''
    AND (
      (i.kind = 'invoice' AND i.status IN ('sent', 'partial'))
      OR (i.kind = 'quote' AND i.status = 'accepted' AND NOT EXISTS (
            SELECT 1 FROM invoices x WHERE x.kind = 'invoice' AND x.deleted_at IS NULL AND x.status <> 'void'
              AND x.order_id IS NOT NULL AND x.order_id = i.order_id))
    )`;
  let n = 0;
  for (const inv of docs) {
    const due = balanceDueFor(inv, payments.balanceDays);
    const stage = reminderStage(due, today, settings.reminders);
    if (!stage) continue;
    const kind = `balance_${stage}`;
    if (settings.off.includes(kind)) continue;
    const m = await docMoney(sql, inv);
    if (m.balance <= 0.004) continue;
    if (stage === "before") {
      // they just heard about the balance (booked, or the invoice arrived): don't remind them yet
      const [recent] = await sql`SELECT 1 FROM email_outbox WHERE invoice_id = ${inv.id} AND status = 'sent'
        AND kind IN ('booked', 'invoice_sent', 'quote_sent') AND sent_at > now() - interval '48 hours' LIMIT 1`;
      if (recent) continue;
    }
    const id = await queueEmail(sql, {
      kind, to: inv.customer_email, toName: inv.customer_name, customerId: inv.customer_id, invoiceId: inv.id,
      dedupeKey: `remind:${inv.id}:${due}:${stage}`,
    });
    if (id) n++;
  }
  return n;
}

/* when a review request goes out: 9 a.m. in Toronto (when the daily job runs), `days` from today */
export function reviewSendAt(days = 1) {
  const [y, m, d] = todayISO().split("-").map(Number);
  const iso = new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
  return new Date(new Date(zonedStart(iso)).getTime() + 9 * 3600 * 1000).toISOString();
}

/*
 * While someone has the app open, the bell asks every minute; at most every five
 * minutes that also sends what's waiting (a delivery note held for its photo, a retry).
 */
export async function tickOutbox(sql) {
  if (!globalThis.__pfSchemaReady8) return null;
  await sql`INSERT INTO settings (key, value, updated_at) VALUES ('email_tick', '{}', now() - interval '1 hour') ON CONFLICT (key) DO NOTHING`;
  const claim = await sql`UPDATE settings SET updated_at = now() WHERE key = 'email_tick' AND updated_at < now() - interval '5 minutes' RETURNING key`;
  if (!claim.length) return null;
  const [due] = await sql`SELECT 1 FROM email_outbox WHERE status = 'queued' AND send_after <= now() LIMIT 1`;
  return due ? processOutbox(sql, { limit: 20 }) : null;
}

/* how long a delivery note waits for its door photo, when there isn't one yet */
export const PHOTO_WAIT_MINUTES = 20;

/*
 * An order was delivered or picked up: tell the client it arrived (deliveries only),
 * and ask for a review the next morning. The delivery note goes at once when there's
 * a door photo; without one it waits a little, and goes as soon as the photo is added.
 */
export async function afterHandover(sql, orderId, { origin = "" } = {}) {
  if (!globalThis.__pfSchemaReady8) return;
  const [o] = await sql`SELECT id, status, customer_id, customer_name, email, fulfillment_type, source, external_ref FROM orders WHERE id = ${orderId}`;
  if (!o || !validEmail(o.email)) return;
  if (o.status === "delivered" && o.fulfillment_type !== "pickup") {
    let photo = null;
    try {
      [photo] = await sql`SELECT 1 FROM media WHERE entity = 'order' AND entity_id = ${o.id} AND kind = 'delivery' AND deleted_at IS NULL LIMIT 1`;
    } catch { /* photos arrive with v5 */ }
    const opts = { kind: "delivered", to: o.email, toName: o.customer_name, customerId: o.customer_id, orderId: o.id, dedupeKey: `delivered:${o.id}` };
    if (photo) await queueAndSend(sql, opts, { origin });
    else await queueEmail(sql, { ...opts, sendAfter: new Date(Date.now() + PHOTO_WAIT_MINUTES * 60000).toISOString() });
  }
  if (["delivered", "picked_up"].includes(o.status)) {
    await queueEmail(sql, { kind: "review", to: o.email, toName: o.customer_name, customerId: o.customer_id, orderId: o.id, dedupeKey: `review:${o.id}`, sendAfter: reviewSendAt(1) });
  }
}

/* recent emails for a document, an order or a customer */
export async function emailsFor(sql, { invoiceId = null, orderId = null, customerId = null, limit = 10 }) {
  if (!globalThis.__pfSchemaReady8) return [];
  try {
    return await sql`SELECT id, kind, to_email, subject, status, error, sent_at, send_after, created_at FROM email_outbox
      WHERE (${invoiceId}::int IS NOT NULL AND invoice_id = ${invoiceId})
         OR (${orderId}::int IS NOT NULL AND order_id = ${orderId})
         OR (${customerId}::int IS NOT NULL AND customer_id = ${customerId})
      ORDER BY id DESC LIMIT ${limit}`;
  } catch {
    return [];
  }
}

/* A door photo was just added: a delivery note waiting for it goes now. */
export async function photoArrived(sql, orderId, { origin = "" } = {}) {
  if (!globalThis.__pfSchemaReady8) return;
  const rows = await sql`UPDATE email_outbox SET send_after = now()
    WHERE order_id = ${orderId} AND kind = 'delivered' AND status = 'queued' RETURNING id`;
  if (!rows.length) return;
  const run = () => processOutbox(sql, { ids: rows.map((r) => r.id), origin }).catch((e) => console.error("email send", e));
  try { after(run); } catch { await run(); }
}
