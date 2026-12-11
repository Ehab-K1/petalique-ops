import { NextResponse } from "next/server";
import { db, getBusiness, invoiceTotals } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { toCSV } from "@/lib/reports";
import { zip } from "@/lib/zip";
import { todayISO, isoDate } from "@/lib/dates";

export const dynamic = "force-dynamic";

/*
 * Privacy requests about one customer (admins only):
 *   GET  → everything the studio holds about them, as a .zip of spreadsheets (an access request)
 *   POST { action: "erase", confirm: "<their name>" } → remove their personal details. Sales,
 *        invoices and payments stay (with amounts and dates) because tax law says to keep
 *        business records for six years; they're no longer linked to a name, phone or address.
 */
const slug = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function sheet(rows, drop = []) {
  const keys = [];
  for (const r of rows.slice(0, 50)) for (const k of Object.keys(r)) if (!drop.includes(k) && !keys.includes(k)) keys.push(k);
  const cell = (v) => (v == null ? "" : v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : v);
  return toCSV(keys.map((k) => ({ key: k, label: k })), rows.map((r) => Object.fromEntries(keys.map((k) => [k, cell(r[k])]))));
}

async function guard(params) {
  const user = await getSessionUser();
  if (!user) return [null, null, NextResponse.json({ error: "Not signed in." }, { status: 401 })];
  if (user.role !== "admin") return [null, null, NextResponse.json({ error: "Only an admin can handle privacy requests." }, { status: 403 })];
  const id = Number((await params).id);
  if (!id) return [null, null, NextResponse.json({ error: "Unknown customer." }, { status: 400 })];
  return [user, id, null];
}

async function related(sql, id) {
  const [orders, contacts] = await Promise.all([
    sql`SELECT * FROM orders WHERE customer_id = ${id} ORDER BY id`,
    sql`SELECT * FROM contacts WHERE customer_id = ${id} ORDER BY id`,
  ]);
  const orderIds = orders.map((o) => o.id);
  const contactIds = contacts.map((c) => c.id);
  const [invoices, payments, activities, photos] = await Promise.all([
    sql`SELECT * FROM invoices WHERE customer_id = ${id} OR order_id = ANY(${orderIds}::int[]) ORDER BY id`,
    sql`SELECT * FROM payments WHERE customer_id = ${id} OR order_id = ANY(${orderIds}::int[]) ORDER BY id`,
    sql`SELECT * FROM sales_activities WHERE customer_id = ${id} OR contact_id = ANY(${contactIds}::int[]) ORDER BY id`,
    sql`SELECT id, entity, entity_id, kind, caption, created_at FROM media
        WHERE deleted_at IS NULL AND entity = 'order' AND entity_id = ANY(${orderIds}::int[]) ORDER BY id`,
  ]);
  return { orders, contacts, invoices, payments, activities, photos, orderIds, contactIds };
}

export async function GET(request, { params }) {
  const [user, id, err] = await guard(params);
  if (err) return err;
  const sql = await db();
  const [customer] = await sql`SELECT * FROM customers WHERE id = ${id}`;
  if (!customer) return NextResponse.json({ error: "Unknown customer." }, { status: 404 });
  const r = await related(sql, id);
  const business = await getBusiness(sql);
  const today = todayISO();
  const invoices = r.invoices.map((i) => {
    const t = invoiceTotals(i);
    return { ...i, subtotal: t.subtotal.toFixed(2), tax: t.tax.toFixed(2), total: t.total.toFixed(2) };
  });
  const readme = [
    `Information ${business.name || "the studio"} holds about ${customer.name}`,
    `Prepared ${today}.`,
    "",
    `customer.csv: contact details and preferences`,
    `orders.csv: ${r.orders.length} order${r.orders.length === 1 ? "" : "s"}`,
    `invoices.csv: ${invoices.length} invoice${invoices.length === 1 ? "" : "s"} and quote${invoices.length === 1 ? "" : "s"}`,
    `payments.csv: ${r.payments.length} payment${r.payments.length === 1 ? "" : "s"}`,
    `contacts.csv and notes.csv: sales records and conversation notes (${r.contacts.length} and ${r.activities.length})`,
    `photos.csv: ${r.photos.length} photo${r.photos.length === 1 ? "" : "s"} attached to their orders (copies on request)`,
    "",
    "Card payments are handled by the payment provider; no card numbers are stored here.",
    "",
  ].join("\r\n");
  const files = [
    { name: "READ ME.txt", data: readme },
    { name: "customer.csv", data: sheet([customer]) },
    { name: "orders.csv", data: sheet(r.orders, ["submission_key"]) },
    { name: "invoices.csv", data: sheet(invoices.map((i) => ({ ...i, issue_date: isoDate(i.issue_date), due_date: isoDate(i.due_date) })), ["token"]) },
    { name: "payments.csv", data: sheet(r.payments) },
    { name: "contacts.csv", data: sheet(r.contacts, ["import_batch"]) },
    { name: "notes.csv", data: sheet(r.activities) },
    { name: "photos.csv", data: sheet(r.photos) },
  ];
  if (globalThis.__pfSchemaReady7 && r.invoices.length) {
    const ids = r.invoices.map((i) => i.id);
    const sigs = await sql`SELECT invoice_id, signer_name, signer_ip, signer_ua, sent_to, signed_at, total, deposit, terms_text
      FROM quote_signatures WHERE invoice_id = ANY(${ids}::int[]) ORDER BY signed_at`;
    if (sigs.length) files.push({ name: "signatures.csv", data: sheet(sigs) });
  }
  const body = zip(files);
  await logActivity(sql, user, "exported", "customer", id, `downloaded customer #${id}'s information for a privacy request`);
  return new Response(body, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${slug(customer.name) || "customer"}-information-${today}.zip"`,
      "Content-Length": String(body.length),
      "Cache-Control": "no-store",
    },
  });
}

export async function POST(request, { params }) {
  const [user, id, err] = await guard(params);
  if (err) return err;
  const b = await request.json().catch(() => ({}));
  if (b.action !== "erase") return NextResponse.json({ error: "Unknown request." }, { status: 400 });
  const sql = await db();
  const [customer] = await sql`SELECT id, name, erased_at FROM customers WHERE id = ${id}`;
  if (!customer) return NextResponse.json({ error: "Unknown customer." }, { status: 404 });
  if (customer.erased_at) return NextResponse.json({ ok: true, already: true });
  const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (norm(b.confirm) !== norm(customer.name)) {
    return NextResponse.json({ error: "Type the customer's name exactly as it's shown to confirm." }, { status: 400 });
  }
  const r = await related(sql, id);
  const label = `Erased customer #${id}`;
  const ids = { o: r.orderIds, c: r.contactIds, i: r.invoices.map((x) => x.id), p: r.payments.map((x) => x.id) };

  // quotes they signed online: the name they typed, their network address and browser go;
  // the time and the fingerprint of what was signed stay with the financial records
  const signers = globalThis.__pfSchemaReady7 && ids.i.length
    ? (await sql`SELECT DISTINCT signer_name FROM quote_signatures WHERE invoice_id = ANY(${ids.i}::int[]) AND erased_at IS NULL`)
        .map((x) => x.signer_name).filter((n) => n && n.length >= 2 && norm(n) !== norm(customer.name))
    : [];
  const v7 = globalThis.__pfSchemaReady7 ? [
    sql`UPDATE quote_signatures SET signer_name = ${label}, signer_ip = '', signer_ua = '', sent_to = '', erased_at = now()
      WHERE invoice_id = ANY(${ids.i}::int[]) AND erased_at IS NULL`,
    sql`UPDATE invoices SET change_request = '' WHERE id = ANY(${ids.i}::int[])`,
    ...signers.map((n) => sql`UPDATE activity SET summary = replace(summary, ${n}, ${label})
      WHERE entity = 'invoice' AND entity_id = ANY(${ids.i}::int[]) AND position(${n} in summary) > 0`),
  ] : [];

  // v8: who the flowers were for, what the card said, what the store sent, and their emails
  const v8 = globalThis.__pfSchemaReady8 ? [
    sql`UPDATE orders SET recipient_name = '', recipient_phone = '', card_message = '', ext_data = '{}'::jsonb
      WHERE id = ANY(${ids.o}::int[])`,
    sql`UPDATE email_outbox SET to_email = '', to_name = '', payload = '{}'::jsonb
      WHERE customer_id = ${id} OR order_id = ANY(${ids.o}::int[]) OR invoice_id = ANY(${ids.i}::int[])`,
  ] : [];

  await sql.transaction([
    ...v7,
    ...v8,
    sql`UPDATE customers SET name = ${label}, phone = '', email = '', company = '', notes = '',
        preferred_flowers = '', preferred_colours = '', preferred_channel = '', birthday = '', anniversary = '',
        occasions = '[]'::jsonb, consent_type = 'unsubscribed', consent_date = ${todayISO()}::date, erased_at = now(), updated_at = now()
      WHERE id = ${id}`,
    sql`UPDATE orders SET customer_name = ${label}, phone = '', email = '', address = '', notes = '', marketing_optin = false
      WHERE id = ANY(${ids.o}::int[])`,
    sql`UPDATE invoices SET customer_name = ${label}, customer_email = '', customer_phone = '', customer_address = '', notes = ''
      WHERE id = ANY(${ids.i}::int[])`,
    sql`UPDATE payments SET customer_name = ${label}, notes = '' WHERE id = ANY(${ids.p}::int[])`,
    sql`UPDATE contacts SET name = 'Erased contact', title = '', email = '', phone = '', linkedin = '', instagram = '',
        requested_arrangement = '', preferred_colours = '', notes = '', consent_type = 'unsubscribed', consent_note = 'erased on request',
        archived_at = COALESCE(archived_at, now()), updated_at = now()
      WHERE id = ANY(${ids.c}::int[])`,
    sql`UPDATE sales_activities SET subject = '', notes = '', next_action = ''
      WHERE customer_id = ${id} OR contact_id = ANY(${ids.c}::int[])`,
    sql`UPDATE opportunities SET title = ${label}, notes = '', next_action = ''
      WHERE customer_id = ${id} OR contact_id = ANY(${ids.c}::int[])`,
    sql`UPDATE tasks SET notes = '' WHERE customer_id = ${id} OR contact_id = ANY(${ids.c}::int[])`,
    // photos of their order (a front door, a table setting) are removed, not just hidden
    sql`UPDATE media SET data = '', thumb = NULL, bytes = 0, token = NULL, caption = '', deleted_at = COALESCE(deleted_at, now())
      WHERE entity = 'order' AND entity_id = ANY(${ids.o}::int[])`,
    // their name comes out of the audit log entries about their records
    sql`UPDATE activity SET summary = replace(summary, ${customer.name}, ${label})
      WHERE position(${customer.name} in summary) > 0 AND (
        (entity = 'customer' AND entity_id = ${id})
        OR (entity = 'order' AND entity_id = ANY(${ids.o}::int[]))
        OR (entity = 'invoice' AND entity_id = ANY(${ids.i}::int[]))
        OR (entity = 'payment' AND entity_id = ANY(${ids.p}::int[]))
        OR (entity IN ('contact', 'lead') AND entity_id = ANY(${ids.c}::int[])))`,
  ]);
  await logActivity(sql, user, "updated", "customer", id,
    `erased customer #${id}'s personal details on request (${ids.o.length} orders and ${ids.i.length} invoices kept for tax records)`);
  return NextResponse.json({ ok: true });
}
