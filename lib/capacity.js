/*
 * Rentals and date limits against the database. A quote's rental lines hold
 * pieces while it's open, book them once it's signed or accepted, and let them
 * go if it's declined, voided, deleted or runs out. An invoice books its rental
 * lines unless the quote it came from already booked them.
 */
import { todayISO, isoDate } from "./dates.js";
import { firstEventDate } from "./payments/math.js";
import { rentalLines, rentalWindow, shiftDays, cleanLimits, bucketOf, bucketLabel, unitsFor, crowded } from "./capacity-shared.js";

const ready = () => !!globalThis.__pfSchemaReady8;

export async function getRentalItems(sql, { all = false } = {}) {
  if (!ready()) return [];
  return all
    ? sql`SELECT * FROM rental_items WHERE deleted_at IS NULL ORDER BY active DESC, sort, lower(name)`
    : sql`SELECT * FROM rental_items WHERE deleted_at IS NULL AND active ORDER BY sort, lower(name)`;
}

export async function getLimits(sql) {
  try {
    const [r] = await sql`SELECT value FROM settings WHERE key = 'date_limits'`;
    return cleanLimits(r?.value?.rules);
  } catch {
    return [];
  }
}

export async function saveLimits(sql, rules) {
  const clean = cleanLimits(rules);
  const value = JSON.stringify({ rules: clean });
  await sql`INSERT INTO settings (key, value, updated_at) VALUES ('date_limits', ${value}, now())
    ON CONFLICT (key) DO UPDATE SET value = ${value}, updated_at = now()`;
  return clean;
}

/* the status a document's rental bookings should have, or "" for none */
function bookingStatus(inv, today = todayISO()) {
  if (!inv || inv.deleted_at) return "";
  if (["declined", "void", "expired"].includes(inv.status)) return "";
  if (inv.kind === "quote") {
    if (inv.status === "accepted" || inv.status === "signed") return "booked";
    const until = isoDate(inv.due_date);
    if (until && until < today) return ""; // the offer ran out
    return "hold";
  }
  return "booked";
}

/*
 * How many of each piece are free for the lines' days. `firm` counts only
 * bookings (what signing must respect); otherwise holds from open quotes are
 * reported too, so the studio sees them while quoting.
 */
export async function rentalAvailability(sql, lines, { excludeInvoiceId = 0 } = {}) {
  if (!ready() || !lines.length) return [];
  const itemIds = [...new Set(lines.map((l) => l.rental_id))];
  const items = await sql`SELECT id, name, quantity, days_before, days_after, active, deleted_at FROM rental_items WHERE id = ANY(${itemIds}::int[])`;
  const byId = new Map(items.map((i) => [i.id, i]));
  const windows = lines.map((l) => rentalWindow(l.date, byId.get(l.rental_id))).filter(Boolean);
  if (!windows.length) return lines.map((l) => ({ ...l, name: byId.get(l.rental_id)?.name || l.name, noDate: true }));
  const from = windows.reduce((m, w) => (w.start < m ? w.start : m), windows[0].start);
  const to = windows.reduce((m, w) => (w.end > m ? w.end : m), windows[0].end);
  const today = todayISO();
  const others = await sql`SELECT b.item_id, b.quantity, b.start_date::text AS start_date, b.end_date::text AS end_date, b.status,
      i.number, i.kind, i.status AS doc_status, i.due_date::text AS due_date
    FROM rental_bookings b LEFT JOIN invoices i ON i.id = b.invoice_id
    WHERE b.item_id = ANY(${itemIds}::int[]) AND b.status IN ('hold', 'booked', 'out')
      AND b.start_date <= ${to} AND b.end_date >= ${from}
      AND COALESCE(b.invoice_id, 0) <> ${excludeInvoiceId || 0}
      AND (i.id IS NULL OR i.deleted_at IS NULL)`;
  const live = others.filter((b) => !(b.status === "hold" && b.kind === "quote" && b.due_date && b.due_date.slice(0, 10) < today));

  return lines.map((l) => {
    const item = byId.get(l.rental_id);
    const w = rentalWindow(l.date, item);
    if (!item || item.deleted_at) return { ...l, missing: true };
    if (!w) return { ...l, name: item.name, total: item.quantity, noDate: true };
    // the busiest day in the window decides what's free
    let booked = 0;
    let held = 0;
    for (let d = w.start; d <= w.end; d = shiftDays(d, 1)) {
      const on = live.filter((b) => b.item_id === l.rental_id && b.start_date.slice(0, 10) <= d && b.end_date.slice(0, 10) >= d);
      booked = Math.max(booked, on.filter((b) => b.status !== "hold").reduce((s, b) => s + b.quantity, 0));
      held = Math.max(held, on.filter((b) => b.status === "hold").reduce((s, b) => s + b.quantity, 0));
    }
    const conflicts = live.filter((b) => b.item_id === l.rental_id && b.start_date.slice(0, 10) <= w.end && b.end_date.slice(0, 10) >= w.start)
      .map((b) => ({ number: b.number || "a booking", qty: b.quantity, status: b.status }));
    return {
      ...l, name: item.name, total: item.quantity, start: w.start, end: w.end,
      booked, held, free: Math.max(0, item.quantity - booked), freeAfterHolds: Math.max(0, item.quantity - booked - held),
      ok: item.quantity - booked >= l.qty, conflicts,
    };
  });
}

/* Make the document's bookings match its rental lines and its status. */
export async function syncRentalBookings(sql, invoiceId) {
  if (!ready() || !invoiceId) return;
  const [inv] = await sql`SELECT * FROM invoices WHERE id = ${invoiceId}`;
  if (!inv) return;
  const status = bookingStatus(inv);
  let lines = status ? rentalLines(inv.items, firstEventDate(inv.event_date)) : [];
  if (lines.length && inv.kind === "invoice" && inv.order_id) {
    // the quote this booking came from already holds the pieces
    const [fromQuote] = await sql`SELECT 1 FROM rental_bookings b JOIN invoices q ON q.id = b.invoice_id
      WHERE q.kind = 'quote' AND q.order_id = ${inv.order_id} AND q.deleted_at IS NULL AND b.status IN ('hold', 'booked', 'out') LIMIT 1`;
    if (fromQuote) lines = [];
  }
  await sql`DELETE FROM rental_bookings WHERE invoice_id = ${inv.id} AND status IN ('hold', 'booked')`;
  if (!lines.length) return;
  const items = await sql`SELECT id, days_before, days_after FROM rental_items WHERE id = ANY(${[...new Set(lines.map((l) => l.rental_id))]}::int[])`;
  const byId = new Map(items.map((i) => [i.id, i]));
  const away = await sql`SELECT line_key FROM rental_bookings WHERE invoice_id = ${inv.id} AND status IN ('out', 'back')`;
  const physical = new Set(away.map((r) => r.line_key));
  for (const l of lines) {
    const w = rentalWindow(l.date, byId.get(l.rental_id));
    if (!w) continue;
    const key = `${l.rental_id}:${l.date}`;
    if (physical.has(key)) continue; // already picked up or back: that row is the record
    await sql`INSERT INTO rental_bookings (item_id, quantity, start_date, end_date, invoice_id, order_id, line_key, status)
      VALUES (${l.rental_id}, ${l.qty}, ${w.start}, ${w.end}, ${inv.id}, ${inv.order_id}, ${key}, ${status})`;
  }
}

/* Before a client signs: is every rented piece still free (counting bookings, not holds)? */
export async function rentalConflicts(sql, inv) {
  if (!ready()) return [];
  const lines = rentalLines(inv.items, firstEventDate(inv.event_date));
  if (!lines.length) return [];
  const avail = await rentalAvailability(sql, lines, { excludeInvoiceId: inv.id });
  return avail.filter((a) => a.missing || a.ok === false);
}

/* A quote converted into an invoice hands its bookings over. */
export async function moveRentalBookings(sql, fromInvoiceId, toInvoiceId) {
  if (!ready()) return;
  await sql`UPDATE rental_bookings SET invoice_id = ${toInvoiceId}, updated_at = now() WHERE invoice_id = ${fromInvoiceId}`;
}

/* ---------- date limits ---------- */

async function ordersBetween(sql, from, to, excludeOrderId = 0) {
  return sql`SELECT id, delivery_date::text AS delivery_date, lines, items_desc, product_types, occasion, order_type, quantity
    FROM orders WHERE delivery_date BETWEEN ${from} AND ${to} AND deleted_at IS NULL AND status <> 'cancelled'
      AND id <> ${excludeOrderId || 0}`;
}

/*
 * What a quote would do to the limits on its event day: for each rule its lines
 * touch, how full that day (weekend, week, month) is now and with this quote.
 */
export async function limitCheck(sql, { eventDate, items, excludeOrderId = 0 }) {
  const rules = await getLimits(sql);
  const day = firstEventDate(eventDate);
  if (!rules.length || !day) return [];
  const mine = { lines: (Array.isArray(items) ? items : []).map((it) => ({ title: it.name, qty: Number(it.qty) || 0 })) };
  const out = [];
  for (const r of rules) {
    const add = unitsFor(mine, r);
    if (!add) continue;
    const b = bucketOf(day, r.period);
    if (!b) continue;
    const orders = await ordersBetween(sql, b.start, b.end, excludeOrderId);
    const used = orders.reduce((s, o) => s + unitsFor(o, r), 0);
    out.push({ id: r.id, label: r.label, max: r.max, used, add, after: used + add, when: bucketLabel(b, r.period), over: used + add > r.max, full: used + add === r.max });
  }
  return out;
}

/* periods coming up that are full or close to it */
export async function upcomingLimits(sql, days = 45) {
  const rules = await getLimits(sql);
  if (!rules.length) return [];
  const today = todayISO();
  // a week or a month can start before today and still be coming up
  const orders = await ordersBetween(sql, shiftDays(today, -31), shiftDays(today, days + 31));
  return crowded(rules, orders).filter((u) => u.bucket.end >= today && u.bucket.start <= shiftDays(today, days))
    .map((u) => ({ id: u.rule.id, label: u.rule.label, used: u.used, max: u.rule.max, when: bucketLabel(u.bucket, u.rule.period), start: u.bucket.start, over: u.used > u.rule.max, full: u.used === u.rule.max }));
}
