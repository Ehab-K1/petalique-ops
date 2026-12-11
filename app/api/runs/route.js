import { route, fail, str, int } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { isoDate, shortDate } from "@/lib/dates";
import { sortStops } from "@/lib/runs-shared.js";
import { runExpiry, newRunToken, deliverableOrders, ordersOnRuns, sendOut } from "@/lib/runs.js";

export const dynamic = "force-dynamic";

const ready = () => { if (!globalThis.__pfSchemaReady8) fail(503, "The app is still updating. Try again in a minute."); };
const ids = (v) => [...new Set((Array.isArray(v) ? v : []).map((x) => parseInt(x, 10)).filter((n) => Number.isFinite(n) && n > 0))].slice(0, 80);

async function loadRun(sql, id) {
  const [run] = await sql`SELECT * FROM delivery_runs WHERE id = ${id} AND deleted_at IS NULL`;
  if (!run) fail(404, "That run was deleted.");
  return run;
}

/* add orders to a run, in a sensible order after what's there; returns [added, skipped] */
async function addStops(sql, user, run, orderIds) {
  const can = await deliverableOrders(sql, orderIds);
  const busy = new Set((await ordersOnRuns(sql, can.map((o) => o.id), run.id)).map((r) => r.order_id));
  const fresh = can.filter((o) => !busy.has(o.id));
  if (!fresh.length) return [0, orderIds.length];
  const full = await sql`SELECT id, address, delivery_time, notes FROM orders WHERE id = ANY(${fresh.map((o) => o.id)}::int[])`;
  const [{ max }] = await sql`SELECT COALESCE(MAX(position), 0)::int AS max FROM delivery_stops WHERE run_id = ${run.id}`;
  let pos = max;
  let added = 0;
  for (const o of sortStops(full)) {
    const r = await sql`INSERT INTO delivery_stops (run_id, order_id, position) VALUES (${run.id}, ${o.id}, ${++pos})
      ON CONFLICT (run_id, order_id) DO NOTHING RETURNING id`;
    if (r.length) {
      added++;
      await logActivity(sql, user, "assigned", "order", o.id,
        `put order #${o.id} on ${run.name}${run.courier_name ? ` with ${run.courier_name}` : ""}`, { run_id: run.id });
    }
  }
  return [added, orderIds.length - added];
}

/* POST — a new run for a day: { date, name?, courier_name?, courier_phone?, order_ids } */
export const POST = route(async ({ sql, user, body }) => {
  ready();
  const date = isoDate(body.date);
  if (!date) fail(400, "Pick the day of the run.");
  const orderIds = ids(body.order_ids);
  if (!orderIds.length) fail(400, "Tick the deliveries that go on this run.");
  const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM delivery_runs WHERE run_date = ${date} AND deleted_at IS NULL`;
  const name = str(body.name, 60) || `Run ${n + 1}`;
  const [run] = await sql`INSERT INTO delivery_runs (run_date, name, courier_name, courier_phone, token, expires_at, created_by)
    VALUES (${date}, ${name}, ${str(body.courier_name, 80)}, ${str(body.courier_phone, 40)}, ${newRunToken()}, ${runExpiry(date)}, ${user.id})
    RETURNING *`;
  const [added, skipped] = await addStops(sql, user, run, orderIds);
  if (!added) {
    await sql`DELETE FROM delivery_runs WHERE id = ${run.id}`;
    fail(409, "Those deliveries are already on a run, done, or cancelled.");
  }
  return { ok: true, id: run.id, token: run.token, added, skipped, label: `${name} · ${shortDate(date)}` };
});

/*
 * PATCH { id, ... }
 *   name, courier_name, courier_phone, notes   change the run
 *   add: [order ids]       more stops at the end
 *   remove: order id       take a stop off (not one that's done)
 *   order: [stop ids]      the stops in this order
 *   out: true              everything on the run is out for delivery
 *   newLink: true          a new courier link; the old one stops working
 */
export const PATCH = route(async ({ sql, user, body }) => {
  ready();
  const id = int(body.id);
  if (!id) fail(400, "Missing run.");
  let run = await loadRun(sql, id);
  const out = { ok: true };

  if (["name", "courier_name", "courier_phone", "notes"].some((k) => body[k] !== undefined)) {
    [run] = await sql`UPDATE delivery_runs SET
        name = ${body.name !== undefined ? str(body.name, 60) || run.name : run.name},
        courier_name = ${body.courier_name !== undefined ? str(body.courier_name, 80) : run.courier_name},
        courier_phone = ${body.courier_phone !== undefined ? str(body.courier_phone, 40) : run.courier_phone},
        notes = ${body.notes !== undefined ? str(body.notes, 500) : run.notes}
      WHERE id = ${id} RETURNING *`;
  }
  if (body.add) {
    const [added, skipped] = await addStops(sql, user, run, ids(body.add));
    out.added = added;
    out.skipped = skipped;
  }
  if (body.remove) {
    const orderId = int(body.remove);
    const [s] = await sql`DELETE FROM delivery_stops WHERE run_id = ${id} AND order_id = ${orderId} AND status = 'pending' RETURNING id`;
    if (!s) fail(409, "That stop is done, so it stays on the run.");
    await logActivity(sql, user, "assigned", "order", orderId, `took order #${orderId} off ${run.name}`, { run_id: id });
  }
  if (Array.isArray(body.order)) {
    const order = ids(body.order);
    for (let i = 0; i < order.length; i++) {
      await sql`UPDATE delivery_stops SET position = ${i + 1} WHERE id = ${order[i]} AND run_id = ${id}`;
    }
  }
  if (body.out) {
    const moved = await sendOut(sql, id);
    for (const o of moved) await logActivity(sql, user, "status", "order", o.id, `moved order #${o.id} to Out for delivery (${run.name})`);
    out.moved = moved.length;
  }
  if (body.newLink) {
    [run] = await sql`UPDATE delivery_runs SET token = ${newRunToken()}, opened_at = NULL WHERE id = ${id} RETURNING *`;
    out.token = run.token;
  }
  return out;
});

/* DELETE { id } — the run and its link go; deliveries not done yet go back to unplanned */
export const DELETE = route(async ({ sql, user, body }) => {
  ready();
  const id = int(body.id);
  const run = await loadRun(sql, id);
  await sql`UPDATE delivery_runs SET deleted_at = now() WHERE id = ${id}`;
  const freed = await sql`DELETE FROM delivery_stops WHERE run_id = ${id} AND status = 'pending' RETURNING order_id`;
  for (const s of freed) await logActivity(sql, user, "assigned", "order", s.order_id, `took order #${s.order_id} off ${run.name} (run deleted)`, { run_id: id });
  return { ok: true, freed: freed.length };
});
