import { route, fail, str, int } from "@/lib/api";
import { logActivity } from "@/lib/activity";

export const dynamic = "force-dynamic";

const ready = () => { if (!globalThis.__pfSchemaReady8) fail(503, "The app is still updating. Try again in a minute."); };
const count = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const price = (v) => (v === "" || v === null || v === undefined ? null : Math.max(0, Math.round(Number(v) * 100) / 100) || 0);

/* POST — a piece the studio lends out: { name, quantity, days_before, days_after, price, notes } */
export const POST = route(async ({ sql, user, body }) => {
  ready();
  const name = str(body.name, 80);
  if (!name) fail(400, "Give it a name, like “Flower wall” or “Gold arch”.");
  const [r] = await sql`INSERT INTO rental_items (name, quantity, days_before, days_after, price, notes)
    VALUES (${name}, ${count(body.quantity, 1, 999, 1)}, ${count(body.days_before, 0, 14, 0)}, ${count(body.days_after, 0, 14, 1)},
            ${price(body.price)}, ${str(body.notes, 300)})
    RETURNING id`;
  await logActivity(sql, user, "created", "settings", null, `added ${name} to rentals`);
  return { ok: true, id: r.id };
});

/*
 * PATCH { id, name?, quantity?, days_before?, days_after?, price?, notes?, active? }   change a piece
 * PATCH { booking, status: "out" | "back" | "booked" }                                 picked up, back, or undo
 */
export const PATCH = route(async ({ sql, user, body }) => {
  ready();
  if (body.booking) {
    const id = int(body.booking);
    const status = ["out", "back", "booked"].includes(body.status) ? body.status : "";
    if (!status) fail(400, "Unknown change.");
    const [b] = await sql`UPDATE rental_bookings SET status = ${status}, updated_at = now(),
        out_at = CASE WHEN ${status}::text = 'out' THEN now() WHEN ${status}::text = 'booked' THEN NULL ELSE out_at END,
        back_at = CASE WHEN ${status}::text = 'back' THEN now() ELSE NULL END
      WHERE id = ${id} AND status IN ('booked', 'out', 'back') RETURNING item_id, order_id, quantity`;
    if (!b) fail(404, "That booking is gone.");
    const [item] = await sql`SELECT name FROM rental_items WHERE id = ${b.item_id}`;
    const words = { out: "sent out", back: "got back", booked: "undid the pickup of" }[status];
    if (b.order_id) await logActivity(sql, user, "updated", "order", b.order_id, `${words} ${b.quantity > 1 ? `${b.quantity} × ` : ""}${item?.name || "a rental"}`);
    return { ok: true };
  }
  const id = int(body.id);
  const [cur] = await sql`SELECT * FROM rental_items WHERE id = ${id} AND deleted_at IS NULL`;
  if (!cur) fail(404, "That piece was deleted.");
  await sql`UPDATE rental_items SET
      name = ${body.name !== undefined ? str(body.name, 80) || cur.name : cur.name},
      quantity = ${body.quantity !== undefined ? count(body.quantity, 1, 999, cur.quantity) : cur.quantity},
      days_before = ${body.days_before !== undefined ? count(body.days_before, 0, 14, cur.days_before) : cur.days_before},
      days_after = ${body.days_after !== undefined ? count(body.days_after, 0, 14, cur.days_after) : cur.days_after},
      price = ${body.price !== undefined ? price(body.price) : cur.price},
      notes = ${body.notes !== undefined ? str(body.notes, 300) : cur.notes},
      active = ${body.active !== undefined ? !!body.active : cur.active}
    WHERE id = ${id}`;
  await logActivity(sql, user, "updated", "settings", null, `changed ${cur.name} in rentals`);
  return { ok: true };
});

/* DELETE { id } — gone from new quotes; bookings already made stay */
export const DELETE = route(async ({ sql, user, body }) => {
  ready();
  const id = int(body.id);
  const [cur] = await sql`UPDATE rental_items SET deleted_at = now(), active = false WHERE id = ${id} AND deleted_at IS NULL RETURNING name`;
  if (!cur) fail(404, "That piece was already deleted.");
  const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM rental_bookings WHERE item_id = ${id} AND status IN ('hold', 'booked', 'out') AND end_date >= CURRENT_DATE`;
  await logActivity(sql, user, "deleted", "settings", null, `removed ${cur.name} from rentals`);
  return { ok: true, upcoming: n };
});
