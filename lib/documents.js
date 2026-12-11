/*
 * Turning a quote or invoice into an order on the board. Shared by the
 * "Convert to order" button and by a client paying a deposit online.
 */
import { invoiceTotals } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { syncOrderPayment, syncInvoicePayment } from "@/lib/sync";
import { todayISO, isoDate } from "@/lib/dates";
import { firstEventDate } from "@/lib/payments/math.js";

export async function createOrderFromDocument(sql, user, inv, { status = null } = {}) {
  const items = Array.isArray(inv.items) ? inv.items : [];
  const itemsDesc = items.map((it) => `${it.qty}× ${it.name ?? it.desc ?? ""}`.trim()).filter(Boolean).join(", ").slice(0, 500)
    || String(inv.notes || "").slice(0, 500) || "See invoice for details";
  const totals = invoiceTotals(inv);
  const today = todayISO();
  // a quote's due date is when the offer runs out, not the event; prefer the event date when it reads as one
  const deliveryDate = firstEventDate(inv.event_date) || isoDate(inv.due_date) || today;
  const hasAddress = String(inv.customer_address || "").trim().length > 0;
  const notes = [
    `Converted from ${inv.kind === "quote" ? "quotation" : "invoice"} ${inv.number}`,
    inv.event_date ? `Event date(s): ${inv.event_date}` : "",
  ].filter(Boolean).join(" · ");

  const rows = status
    ? await sql`
      INSERT INTO orders (customer_id, customer_name, phone, email, order_type, items_desc,
                          delivery_date, delivery_time, address, payment_status, total, notes,
                          fulfillment_type, occasion, source, status)
      VALUES (${inv.customer_id}, ${inv.customer_name}, ${inv.customer_phone || ""}, ${inv.customer_email || ""},
              ${"retail"}, ${itemsDesc}, ${deliveryDate}, ${""}, ${inv.customer_address || ""},
              ${inv.status === "paid" ? "paid" : "unpaid"}, ${totals.total}, ${notes},
              ${hasAddress ? "delivery" : "pickup"}, ${""}, ${"invoice"}, ${status})
      RETURNING id`
    : await sql`
      INSERT INTO orders (customer_id, customer_name, phone, email, order_type, items_desc,
                          delivery_date, delivery_time, address, payment_status, total, notes,
                          fulfillment_type, occasion, source)
      VALUES (${inv.customer_id}, ${inv.customer_name}, ${inv.customer_phone || ""}, ${inv.customer_email || ""},
              ${"retail"}, ${itemsDesc}, ${deliveryDate}, ${""}, ${inv.customer_address || ""},
              ${inv.status === "paid" ? "paid" : "unpaid"}, ${totals.total}, ${notes},
              ${hasAddress ? "delivery" : "pickup"}, ${""}, ${"invoice"})
      RETURNING id`;

  const orderId = rows[0].id;
  await sql`UPDATE invoices SET order_id = ${orderId} WHERE id = ${inv.id} AND order_id IS NULL`;
  await sql`UPDATE payments SET order_id = ${orderId} WHERE invoice_id = ${inv.id} AND order_id IS NULL`;
  if (globalThis.__pfSchemaReady8) {
    // the order keeps the document's lines (for date limits and recipes) and its rented pieces
    const lines = items.filter((it) => String(it.name ?? it.desc ?? "").trim()).map((it) => ({
      title: String(it.name ?? it.desc ?? "").trim(), variant: "", qty: Number(it.qty) || 0, price: Number(it.price) || 0,
      ...(it.rental_id ? { rental_id: it.rental_id } : {}),
    }));
    await sql`UPDATE orders SET lines = ${JSON.stringify(lines)} WHERE id = ${orderId}`;
    await sql`UPDATE rental_bookings SET order_id = ${orderId}, updated_at = now() WHERE invoice_id = ${inv.id}`;
  }
  await syncOrderPayment(sql, orderId);
  await logActivity(sql, user, "converted", "order", orderId,
    `created order #${orderId} from ${inv.number}`, { invoice_id: inv.id });
  return orderId;
}

/*
 * A deposit paid against a quote follows it onto the invoice that replaces it,
 * so the invoice shows it as already paid and asks only for the balance.
 */
export async function carryQuotePayments(sql, invoiceId, quoteId = null) {
  const [inv] = await sql`SELECT id, kind, order_id FROM invoices WHERE id = ${invoiceId}`;
  if (!inv || inv.kind !== "invoice") return 0;
  const moved = await sql`UPDATE payments SET invoice_id = ${inv.id}, order_id = COALESCE(order_id, ${inv.order_id})
    WHERE deleted_at IS NULL AND invoice_id IN (
      SELECT id FROM invoices WHERE kind = 'quote' AND (id = ${quoteId || 0} OR (order_id IS NOT NULL AND order_id = ${inv.order_id || 0}))
    )
    RETURNING id`;
  if (moved.length) await syncInvoicePayment(sql, inv.id);
  return moved.length;
}
