import { NextResponse } from "next/server";
import crypto from "crypto";
import { db, invoiceTotals, getBusiness } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { findOrCreateCustomer, syncOrderPayment } from "@/lib/sync";
import { changeStage, convertOpportunity } from "@/lib/crm";
import { stageIndex } from "@/lib/crm-constants";
import { todayISO, addDays } from "@/lib/dates";
import { userCan } from "@/lib/app-perms";
import { createOrderFromDocument, carryQuotePayments } from "@/lib/documents";
import { fingerprint } from "@/lib/payments/math.js";
import { closeOpenCheckouts } from "@/lib/payments/flow.js";
import { getEmails, emailReadiness, queueAndSend, validEmail } from "@/lib/email/outbox.js";
import { syncRentalBookings, moveRentalBookings } from "@/lib/capacity.js";

/* Keep a quote's sales deal in step: sent → Quote/Proposal Sent, accepted → won + order. */
async function syncQuoteToDeal(sql, user, invoiceId) {
  try {
    const [q] = await sql`SELECT id, kind, status, opportunity_id, order_id FROM invoices WHERE id = ${invoiceId}`;
    if (!q?.opportunity_id || q.kind !== "quote") return null;
    const [opp] = await sql`SELECT * FROM opportunities WHERE id = ${q.opportunity_id} AND deleted_at IS NULL`;
    if (!opp) return null;
    if (!opp.quote_id || q.status === "accepted") await sql`UPDATE opportunities SET quote_id = ${q.id} WHERE id = ${opp.id}`;
    if (q.status === "sent" && opp.status === "open") {
      const target = opp.pipeline === "b2b" ? "proposal_sent" : "quote_sent";
      if (stageIndex(opp.pipeline, opp.stage) < stageIndex(opp.pipeline, target)) await changeStage(sql, user, opp, target);
      // a quote that's out needs chasing
      const due = addDays(todayISO(), 2);
      await sql`INSERT INTO tasks (title, type, due_date, assignee_id, opportunity_id, account_id, contact_id, customer_id, dedupe_key, created_by)
        VALUES ('Follow up on the quote', 'quote_follow_up', ${due}, ${opp.owner_id}, ${opp.id},
                ${opp.account_id}, ${opp.contact_id}, ${opp.customer_id}, ${"quote-follow:" + q.id}, ${user?.id || null})
        ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`;
    }
    if (q.status === "accepted" && opp.status !== "lost") {
      return await convertOpportunity(sql, user, opp.id, { quoteId: q.id });
    }
  } catch (err) {
    console.error("quote → deal sync failed", err);
  }
  return null;
}

// DATE columns read from raw Postgres rows arrive as JS Date objects, and
// String(dateObject).slice(0,10) silently produces garbage. Normalize first.
function toISODate(d) {
  if (!d) return "";
  if (d instanceof Date) {
    if (isNaN(d.getTime())) return "";
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const day = String(d.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }
  return String(d).slice(0, 10);
}

// items keep a flexible shape: {section, name, detail, qty, price}.
// Older invoices saved as {desc, qty, price} still render fine.
function cleanItems(items) {
  if (!Array.isArray(items)) return [];
  return items
    .map((it) => {
      const line = {
        section: String(it.section || "").trim().slice(0, 100),
        name: String(it.name ?? it.desc ?? "").trim().slice(0, 160),
        detail: String(it.detail || "").trim().slice(0, 400),
        qty: Math.max(0, Number(it.qty) || 0),
        price: Math.max(0, Number(it.price) || 0),
      };
      // a rental line: which piece, for which day (empty day: the first event day)
      const rentalId = parseInt(it.rental_id, 10);
      if (rentalId > 0) {
        line.rental_id = rentalId;
        line.rental_date = /^\d{4}-\d{2}-\d{2}$/.test(String(it.rental_date || "")) ? it.rental_date : "";
      }
      return line;
    })
    .filter((it) => it.name);
}

async function nextNumber(sql, kind) {
  const year = new Date().getFullYear();
  const [{ c }] = await sql`SELECT COUNT(*)::int AS c FROM invoices WHERE kind = ${kind}`;
  return `${kind === "quote" ? "QUO" : "INV"}-${year}-${String(c + 1).padStart(3, "0")}`;
}

export async function POST(request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const b = await request.json();
  const sql = await db();

  try {

  // One-click "create invoice from order" — pre-filled and linked both ways.
  if (b.fromOrder) {
    const [o] = await sql`SELECT * FROM orders WHERE id = ${parseInt(b.fromOrder, 10)} AND deleted_at IS NULL`;
    if (!o) return NextResponse.json({ error: "Order not found." }, { status: 404 });
    const kind = b.kind === "quote" ? "quote" : "invoice";
    const number = await nextNumber(sql, kind);
    const token = crypto.randomBytes(16).toString("hex");
    const itemName = (o.product_types || o.items_desc || "Floral arrangement").slice(0, 160);
    const items = [{ section: "", name: itemName, detail: o.items_desc !== itemName ? String(o.items_desc || "").slice(0, 400) : "", qty: 1, price: Number(o.total) || 0 }];
    const rows = await sql`
      INSERT INTO invoices (number, kind, status, customer_id, customer_name, customer_email,
                            customer_phone, customer_address, order_id, items, tax_rate, discount,
                            issue_date, due_date, event_date, deposit_pct, notes, token)
      VALUES (${number}, ${kind}, ${"draft"}, ${o.customer_id}, ${o.customer_name},
              ${o.email || ""}, ${o.phone || ""}, ${o.address || ""}, ${o.id},
              ${JSON.stringify(items)}, ${0}, ${0},
              ${todayISO()}, ${toISODate(o.delivery_date) || null},
              ${""}, ${0}, ${""}, ${token})
      RETURNING id, number, token`;
    await logActivity(sql, user, "created", "invoice", rows[0].id,
      `created ${number} from order #${o.id} (${o.customer_name})`, { order_id: o.id });
    if (kind === "invoice") await carryQuotePayments(sql, rows[0].id);
    return NextResponse.json({ ok: true, ...rows[0] });
  }

  if (!b.customer_name) {
    return NextResponse.json({ error: "Customer name is required." }, { status: 400 });
  }
  const items = cleanItems(b.items);
  if (items.length === 0) {
    return NextResponse.json({ error: "At least one line item is required." }, { status: 400 });
  }
  const kind = b.kind === "quote" ? "quote" : "invoice";
  const number = await nextNumber(sql, kind);
  const token = crypto.randomBytes(16).toString("hex");
  // no date given: invoices fall due after the studio's payment terms, quotes stay valid for its quote window
  const issueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(b.issue_date || "")) ? b.issue_date : todayISO();
  let dueDate = b.due_date || null;
  if (!dueDate) {
    const biz = await getBusiness(sql);
    const days = Number(kind === "quote" ? biz.quote_valid_days : biz.payment_terms_days) || 0;
    if (days > 0) dueDate = addDays(issueDate, days);
  }

  let customerId = b.customer_id ? parseInt(b.customer_id, 10) : null;
  if (!customerId) {
    customerId = await findOrCreateCustomer(sql, {
      name: b.customer_name, phone: b.customer_phone, email: b.customer_email,
    });
  }

  const rows = await sql`
    INSERT INTO invoices (number, kind, status, customer_id, customer_name, customer_email,
                          customer_phone, customer_address, order_id, items, tax_rate, discount,
                          issue_date, due_date, event_date, deposit_pct, notes, token, opportunity_id)
    VALUES (${number}, ${kind}, ${"draft"},
            ${customerId},
            ${String(b.customer_name).trim()},
            ${String(b.customer_email || "").trim()},
            ${String(b.customer_phone || "").trim()},
            ${String(b.customer_address || "").trim()},
            ${b.order_id ? parseInt(b.order_id, 10) : null},
            ${JSON.stringify(items)},
            ${Number(b.tax_rate) || 0},
            ${Number(b.discount) || 0},
            ${issueDate},
            ${dueDate},
            ${String(b.event_date || "").trim().slice(0, 120)},
            ${Number(b.deposit_pct) || 0},
            ${String(b.notes || "").trim()},
            ${token}, ${b.opportunity_id ? parseInt(b.opportunity_id, 10) : null})
    RETURNING id, number, token`;
  await logActivity(sql, user, "created", "invoice", rows[0].id,
    `created ${number} for ${String(b.customer_name).trim()}`);
  if (kind === "invoice" && b.order_id) await carryQuotePayments(sql, rows[0].id);
  await syncRentalBookings(sql, rows[0].id);
  if (b.opportunity_id) {
    const oid = parseInt(b.opportunity_id, 10);
    await sql`UPDATE opportunities SET quote_id = COALESCE(quote_id, ${rows[0].id}), customer_id = COALESCE(customer_id, ${customerId}) WHERE id = ${oid}`;
    await logActivity(sql, user, "quote", "opportunity", oid, `drafted ${number} (${kind})`);
  }
  return NextResponse.json({ ok: true, ...rows[0] });

  } catch (err) {
    console.error("invoice POST error", err);
    return NextResponse.json({ error: err.message || "Something went wrong." }, { status: 500 });
  }
}

export async function PATCH(request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const b = await request.json();
  if (!b.id) return NextResponse.json({ error: "Missing id." }, { status: 400 });
  const sql = await db();

  try {

  if (b.restore) {
    const [inv] = await sql`UPDATE invoices SET deleted_at = NULL WHERE id = ${b.id} RETURNING number, order_id`;
    if (inv?.order_id) await syncOrderPayment(sql, inv.order_id);
    await logActivity(sql, user, "restored", "invoice", parseInt(b.id, 10), `restored ${inv?.number || `invoice #${b.id}`}`);
    await syncRentalBookings(sql, parseInt(b.id, 10));
    return NextResponse.json({ ok: true });
  }

  // "Email to client": the quote or invoice link, in the studio's words from Settings → Emails
  if (b.email) {
    if (!globalThis.__pfSchemaReady8) return NextResponse.json({ error: "Emails aren't ready yet. Try again in a minute." }, { status: 503 });
    const id = parseInt(b.id, 10);
    const [inv] = await sql`SELECT * FROM invoices WHERE id = ${id} AND deleted_at IS NULL`;
    if (!inv) return NextResponse.json({ error: "This document is gone." }, { status: 404 });
    const what = inv.kind === "quote" ? "quote" : "invoice";
    if (!validEmail(inv.customer_email)) {
      return NextResponse.json({ error: `Add the client's email address to the ${what} first (Edit).` }, { status: 400 });
    }
    if (["void", "declined"].includes(inv.status)) return NextResponse.json({ error: `This ${what} is closed.` }, { status: 409 });
    if (inv.kind === "quote" && inv.status === "accepted") {
      return NextResponse.json({ error: "This quote is already accepted. The client got the booking email when they booked." }, { status: 409 });
    }
    const settings = await getEmails(sql);
    const ready = emailReadiness(settings);
    if (!ready.ready) {
      const why = !ready.key ? "Client emails aren't connected yet (the Resend key isn't in Vercel)."
        : !ready.from ? "Add the address emails come from in Settings → Emails."
        : "Client emails are switched off in Settings → Emails.";
      return NextResponse.json({ error: why, setup: true }, { status: 409 });
    }
    const kind = inv.kind === "quote" ? "quote_sent" : "invoice_sent";
    if (settings.off.includes(kind)) return NextResponse.json({ error: `The “${what} sent” email is switched off in Settings → Emails.`, setup: true }, { status: 409 });
    // a double tap sends once
    const r = await queueAndSend(sql, {
      kind, to: inv.customer_email, toName: inv.customer_name, customerId: inv.customer_id, invoiceId: inv.id,
      dedupeKey: `send:${inv.id}:${Math.floor(Date.now() / 60000)}`, createdBy: user.id,
    }, { origin: new URL(request.url).origin, wait: true });
    if (!r.id) return NextResponse.json({ error: "It went out a moment ago. Wait a minute to send it again." }, { status: 409 });
    if (!r.sent) {
      const [row] = await sql`SELECT status, error FROM email_outbox WHERE id = ${r.id}`;
      return NextResponse.json({ error: `The email didn't go out. ${row?.error || "Try again in a minute."}`, status: row?.status }, { status: 502 });
    }
    if (inv.status === "draft") {
      await sql`UPDATE invoices SET status = 'sent' WHERE id = ${id} AND status = 'draft'`;
      await syncQuoteToDeal(sql, user, id);
    }
    await logActivity(sql, user, "emailed", "invoice", id, `emailed ${inv.number} to ${inv.customer_email}`);
    return NextResponse.json({ ok: true, sent: true, to: inv.customer_email });
  }

  if (b.status !== undefined) {
    const [inv] = await sql`SELECT number, status, order_id, kind FROM invoices WHERE id = ${b.id}`;
    await sql`UPDATE invoices SET status = ${b.status} WHERE id = ${b.id}`;
    await syncRentalBookings(sql, parseInt(b.id, 10)); // declined or void lets rented pieces go; accepted books them
    if (globalThis.__pfSchemaReady7 && ["accepted", "declined", "void", "expired"].includes(b.status)) {
      await sql`UPDATE invoices SET change_request = '', change_request_at = NULL WHERE id = ${b.id} AND change_request <> ''`;
      if (b.status !== "accepted") await closeOpenCheckouts(sql, parseInt(b.id, 10));
    }
    // Marking an invoice paid by hand also settles its linked order.
    if (b.status === "paid" && inv?.order_id) {
      await sql`UPDATE orders SET payment_status = 'paid' WHERE id = ${inv.order_id}`;
    }
    if (inv && inv.status !== b.status) {
      await logActivity(sql, user, "status", "invoice", parseInt(b.id, 10),
        `marked ${inv.number} as ${b.status}`);
      const conv = await syncQuoteToDeal(sql, user, parseInt(b.id, 10));
      if (conv?.orderId) return NextResponse.json({ ok: true, orderId: conv.orderId, created: conv.created });
    }
  }

  if (b.edit) {
    const items = cleanItems(b.items);
    if (!b.customer_name || items.length === 0) {
      return NextResponse.json({ error: "Customer name and at least one item are required." }, { status: 400 });
    }
    let customerId = b.customer_id ? parseInt(b.customer_id, 10) : null;
    if (!customerId) {
      customerId = await findOrCreateCustomer(sql, {
        name: b.customer_name, phone: b.customer_phone, email: b.customer_email,
      });
    }
    const [before] = await sql`SELECT * FROM invoices WHERE id = ${b.id}`;
    await sql`UPDATE invoices SET
      customer_id = ${customerId},
      customer_name = ${String(b.customer_name).trim()},
      customer_email = ${String(b.customer_email || "").trim()},
      customer_phone = ${String(b.customer_phone || "").trim()},
      customer_address = ${String(b.customer_address || "").trim()},
      order_id = ${b.order_id ? parseInt(b.order_id, 10) : null},
      items = ${JSON.stringify(items)},
      tax_rate = ${Number(b.tax_rate) || 0},
      discount = ${Number(b.discount) || 0},
      issue_date = ${b.issue_date || todayISO()},
      due_date = ${b.due_date || null},
      event_date = ${String(b.event_date || "").trim().slice(0, 120)},
      deposit_pct = ${Number(b.deposit_pct) || 0},
      notes = ${String(b.notes || "").trim()},
      opportunity_id = ${b.opportunity_id ? parseInt(b.opportunity_id, 10) : null}
      WHERE id = ${b.id}`;
    await logActivity(sql, user, "updated", "invoice", parseInt(b.id, 10),
      `updated invoice #${b.id} — ${String(b.customer_name).trim()}`);
    if (globalThis.__pfSchemaReady7 && before?.kind === "quote") {
      const [after] = await sql`SELECT * FROM invoices WHERE id = ${b.id}`;
      // a changed quote no longer matches what the client signed: they sign again
      if (before.status === "signed" && fingerprint(before) !== fingerprint(after)) {
        await sql`UPDATE invoices SET status = 'sent' WHERE id = ${b.id} AND status = 'signed'`;
        await closeOpenCheckouts(sql, before.id);
        await logActivity(sql, user, "status", "invoice", parseInt(b.id, 10),
          `changed ${after.number} after it was signed; the client will be asked to sign again`);
      }
      // editing is the studio's answer to "Ask for changes"
      if (before.change_request) await sql`UPDATE invoices SET change_request = '', change_request_at = NULL WHERE id = ${b.id}`;
    }
    await syncRentalBookings(sql, parseInt(b.id, 10));
  }

  // convert quote → invoice
  if (b.convert) {
    const [inv] = await sql`SELECT * FROM invoices WHERE id = ${b.id} AND kind = 'quote'`;
    if (!inv) return NextResponse.json({ error: "Quote not found." }, { status: 404 });
    const number = await nextNumber(sql, "invoice");
    const token = crypto.randomBytes(16).toString("hex");
    const rows = await sql`
      INSERT INTO invoices (number, kind, status, customer_id, customer_name, customer_email,
                            customer_phone, customer_address, order_id, items, tax_rate, discount,
                            issue_date, due_date, event_date, deposit_pct, notes, token)
      VALUES (${number}, ${"invoice"}, ${"draft"}, ${inv.customer_id}, ${inv.customer_name},
              ${inv.customer_email}, ${inv.customer_phone}, ${inv.customer_address}, ${inv.order_id},
              ${JSON.stringify(inv.items)}, ${inv.tax_rate}, ${inv.discount},
              ${todayISO()}, ${null}, ${inv.event_date || ""}, ${inv.deposit_pct || 0},
              ${inv.notes}, ${token})
      RETURNING id, number`;
    if (inv.opportunity_id) await sql`UPDATE invoices SET opportunity_id = ${inv.opportunity_id} WHERE id = ${rows[0].id}`;
    await sql`UPDATE invoices SET status = 'accepted' WHERE id = ${b.id}`;
    await carryQuotePayments(sql, rows[0].id, inv.id);
    // the rented pieces go with it
    await moveRentalBookings(sql, inv.id, rows[0].id);
    await syncRentalBookings(sql, rows[0].id);
    await logActivity(sql, user, "converted", "invoice", rows[0].id,
      `converted ${inv.number} into ${number}`);
    return NextResponse.json({ ok: true, ...rows[0] });
  }

  // convert an invoice/quote → a firm order on the Orders page
  if (b.convertToOrder) {
    const [inv] = await sql`SELECT * FROM invoices WHERE id = ${b.id}`;
    if (!inv) return NextResponse.json({ error: "Document not found." }, { status: 404 });
    if (inv.order_id) {
      return NextResponse.json({ error: `Already linked to order #${inv.order_id}.` }, { status: 400 });
    }
    // A quote that belongs to a sales deal converts through the CRM, so the deal
    // is marked won and linked — one order, never two.
    if (inv.opportunity_id) {
      const r = await convertOpportunity(sql, user, inv.opportunity_id, { quoteId: inv.kind === "quote" ? inv.id : null });
      if (inv.kind === "invoice") await sql`UPDATE invoices SET order_id = ${r.orderId} WHERE id = ${inv.id} AND order_id IS NULL`;
      return NextResponse.json({ ok: true, orderId: r.orderId });
    }

    const orderId = await createOrderFromDocument(sql, user, inv);
    return NextResponse.json({ ok: true, orderId });
  }

  return NextResponse.json({ ok: true });

  } catch (err) {
    console.error("invoice PATCH error", err);
    return NextResponse.json({ error: err.message || "Something went wrong. Please try again." }, { status: 500 });
  }
}

export async function DELETE(request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const b = await request.json();
  if (!b.id) return NextResponse.json({ error: "Missing id." }, { status: 400 });
  const sql = await db();
  if (!(await userCan(sql, user, "records.delete"))) {
    return NextResponse.json({ error: "Your role can't move invoices or quotes to the trash. Ask the studio owner if this one needs to go." }, { status: 403 });
  }
  const [inv] = await sql`UPDATE invoices SET deleted_at = now() WHERE id = ${b.id} RETURNING number, order_id`;
  if (inv?.order_id) await syncOrderPayment(sql, inv.order_id);
  await syncRentalBookings(sql, parseInt(b.id, 10));
  await logActivity(sql, user, "deleted", "invoice", parseInt(b.id, 10),
    `moved ${inv?.number || `invoice #${b.id}`} to trash`);
  return NextResponse.json({ ok: true, undoable: true });
}
