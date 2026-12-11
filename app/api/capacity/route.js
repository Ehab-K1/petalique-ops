import { route } from "@/lib/api";
import { rentalLines } from "@/lib/capacity-shared.js";
import { rentalAvailability, limitCheck } from "@/lib/capacity.js";
import { lineCosts } from "@/lib/costing.js";
import { firstEventDate } from "@/lib/payments/math.js";

export const dynamic = "force-dynamic";

/*
 * POST { invoice_id?, event_date, items } — while a quote is being written: are its
 * rented pieces free on their days, what it does to the studio's date limits, and
 * what each line costs to make against its price.
 */
export const POST = route(async ({ sql, body }) => {
  if (!globalThis.__pfSchemaReady8) return { rentals: [], limits: [], costs: [] };
  const invoiceId = parseInt(body.invoice_id, 10) || 0;
  const items = Array.isArray(body.items) ? body.items.slice(0, 200) : [];
  const lines = rentalLines(items, firstEventDate(body.event_date));
  let excludeOrderId = 0;
  if (invoiceId) {
    const [inv] = await sql`SELECT order_id FROM invoices WHERE id = ${invoiceId}`;
    excludeOrderId = inv?.order_id || 0; // a booked quote's own order is already counted
  }
  const [rentals, limits, costs] = await Promise.all([
    rentalAvailability(sql, lines, { excludeInvoiceId: invoiceId }),
    limitCheck(sql, { eventDate: body.event_date, items, excludeOrderId }),
    lineCosts(sql, items), // staff only: this route needs a signed-in user
  ]);
  return { rentals, limits, costs };
});
