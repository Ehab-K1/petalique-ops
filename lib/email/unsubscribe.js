/*
 * A customer asked for no more review requests or offers. Emails about their own
 * orders (receipts, deliveries, reminders of what they owe) still go out: those
 * aren't marketing.
 */
import { logActivity } from "@/lib/activity";
import { todayISO } from "@/lib/dates";
export { readUnsubscribeToken } from "./outbox.js";

export async function unsubscribeCustomer(sql, customerId, how = "link in an email") {
  const [c] = await sql`UPDATE customers SET consent_type = 'unsubscribed', consent_date = ${todayISO()}
    WHERE id = ${customerId} AND COALESCE(consent_type, 'none') <> 'unsubscribed' AND deleted_at IS NULL
    RETURNING id, name`;
  if (globalThis.__pfSchemaReady8) {
    await sql`UPDATE email_outbox SET status = 'skipped', error = 'The customer unsubscribed.'
      WHERE customer_id = ${customerId} AND status = 'queued' AND kind = 'review'`;
  }
  if (c) {
    await logActivity(sql, { id: null, name: c.name }, "updated", "customer", c.id,
      `${c.name} unsubscribed from review requests and offers (${how})`);
  }
  return !!c;
}
