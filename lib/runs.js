/*
 * Delivery runs against the database: a run is a day's stops for one courier,
 * with a private link the courier opens on their phone. The link shows each
 * stop's name, address, phone, time and notes, never prices or card messages,
 * and stops working the day after the run.
 */
import { randomToken } from "@/lib/security/crypto.js";
import { zonedStart, isoDate, addDays } from "@/lib/dates";

export const RUN_TOKEN = /^[A-Za-z0-9_-]{24,64}$/;

/* the courier's link works through the day after the run */
export function runExpiry(runDate) {
  return zonedStart(addDays(isoDate(runDate), 2));
}

export const newRunToken = () => randomToken(24);

/* what a stop carries: enough to deliver it, nothing about money */
export async function runStops(sql, runIds) {
  if (!runIds.length) return [];
  return sql`SELECT s.id, s.run_id, s.order_id, s.position, s.status, s.reason, s.note, s.done_at, s.media_id,
      o.customer_name, o.recipient_name, o.recipient_phone, o.phone, o.address, o.delivery_time, o.notes,
      o.items_desc, o.product_types, o.status AS order_status, o.external_name, m.token AS photo_token
    FROM delivery_stops s JOIN orders o ON o.id = s.order_id
    LEFT JOIN media m ON m.id = s.media_id AND m.deleted_at IS NULL
    WHERE s.run_id = ANY(${runIds}::int[]) AND o.deleted_at IS NULL
    ORDER BY s.run_id, s.position, s.id`;
}

export async function loadRunByToken(sql, token) {
  if (!RUN_TOKEN.test(String(token || ""))) return null;
  const [run] = await sql`SELECT * FROM delivery_runs WHERE token = ${token} AND deleted_at IS NULL`;
  return run || null;
}

export const runOpen = (run, now = new Date()) => !!run && !run.deleted_at && (!run.expires_at || new Date(run.expires_at) > now);

/* the courier, as the activity log names them */
export const courierActor = (run) => ({ id: null, name: run?.courier_name ? `${run.courier_name} (courier)` : "Courier" });

/* orders that can go on a run: deliveries, not done, not cancelled */
export async function deliverableOrders(sql, ids) {
  if (!ids.length) return [];
  return sql`SELECT id, delivery_date, status, fulfillment_type, address FROM orders
    WHERE id = ANY(${ids}::int[]) AND deleted_at IS NULL AND COALESCE(fulfillment_type, 'delivery') = 'delivery'
      AND status NOT IN ('cancelled', 'delivered', 'picked_up')`;
}

/* orders already waiting on another live run */
export async function ordersOnRuns(sql, ids, exceptRunId = 0) {
  if (!ids.length) return [];
  return sql`SELECT s.order_id, r.name FROM delivery_stops s JOIN delivery_runs r ON r.id = s.run_id
    WHERE s.order_id = ANY(${ids}::int[]) AND r.deleted_at IS NULL AND r.id <> ${exceptRunId} AND s.status = 'pending'`;
}

/*
 * The same steps as moving an order to Delivered on the board: when it left,
 * stems used up, the sales deal and customer kept in step.
 */
export async function markDelivered(sql, actor, orderId) {
  const [prev] = await sql`SELECT status, customer_name, customer_id FROM orders WHERE id = ${orderId}`;
  if (!prev || prev.status === "delivered") return false;
  await sql`UPDATE orders SET status = 'delivered', updated_at = now(), fulfilled_at = COALESCE(fulfilled_at, now()) WHERE id = ${orderId}`;
  await sql`UPDATE inventory_batches SET status = 'used' WHERE assigned_order_id = ${orderId} AND status = 'reserved'`;
  try {
    const { syncOppFromOrder, refreshCustomerCategory } = await import("@/lib/crm");
    if (globalThis.__pfSchemaReady4) {
      await syncOppFromOrder(sql, actor, orderId);
      await refreshCustomerCategory(sql, prev.customer_id);
    }
  } catch (e) { console.error("run → pipeline sync failed", e); }
  return true;
}

/* orders on the run that haven't left yet are now out for delivery */
export async function sendOut(sql, runId) {
  return sql`UPDATE orders o SET status = 'out_for_delivery', updated_at = now()
    FROM delivery_stops s WHERE s.run_id = ${runId} AND s.order_id = o.id AND s.status = 'pending'
      AND o.status IN ('pending', 'confirmed', 'prepping') AND o.deleted_at IS NULL
    RETURNING o.id`;
}
