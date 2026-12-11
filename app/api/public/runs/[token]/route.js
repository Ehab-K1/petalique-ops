import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { hit } from "@/lib/security/ratelimit.js";
import { clientInfo } from "@/lib/security/crypto.js";
import { decodeImage, newMediaToken, MAX_THUMB_BYTES } from "@/lib/media";
import { afterHandover } from "@/lib/email/outbox.js";
import { FAIL_REASONS, reasonLabel } from "@/lib/runs-shared.js";
import { loadRunByToken, runOpen, courierActor, markDelivered, sendOut } from "@/lib/runs.js";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const COURIER_NOTE = /^Courier couldn't deliver/;
const err = (status, error) => NextResponse.json({ error }, { status });

/*
 * Public: what a courier does from their run link. The link is the key: it only
 * reaches this run's stops, and only until the day after the run.
 *   { action: "start" }                                   everything's out for delivery
 *   { action: "delivered", stop_id, photo?, thumb?, note? }
 *   { action: "failed", stop_id, reason, note? }
 *   { action: "retry", stop_id }                          a stop that failed goes back on the list
 */
export async function POST(request, { params }) {
  const { token } = await params;
  const sql = await db();
  if (!globalThis.__pfSchemaReady8) return err(503, "The app is updating. Try again in a minute.");
  const { ip } = clientInfo(request);
  const [perIp, perRun] = await Promise.all([
    hit(sql, `run:ip:${ip || "unknown"}`, 120, 600),
    hit(sql, `run:link:${String(token).slice(0, 40)}`, 400, 3600),
  ]);
  if (!perIp.ok || !perRun.ok) return err(429, "Too many taps. Wait a minute and try again.");

  const run = await loadRunByToken(sql, token);
  if (!run) return err(404, "This run link doesn't work. Ask the studio for a new one.");
  if (!runOpen(run)) return err(410, "This run has ended. Call the studio if you still have a delivery.");
  const b = await request.json().catch(() => ({}));
  const who = courierActor(run);

  if (b.action === "start") {
    const moved = await sendOut(sql, run.id);
    if (!run.opened_at) await sql`UPDATE delivery_runs SET opened_at = now() WHERE id = ${run.id}`;
    for (const o of moved) await logActivity(sql, who, "status", "order", o.id, `took order #${o.id} out for delivery (${run.name})`);
    return NextResponse.json({ ok: true, moved: moved.length });
  }

  const stopId = parseInt(b.stop_id, 10);
  const [stop] = Number.isFinite(stopId)
    ? await sql`SELECT s.*, o.status AS order_status, o.needs_check FROM delivery_stops s JOIN orders o ON o.id = s.order_id
        WHERE s.id = ${stopId} AND s.run_id = ${run.id} AND o.deleted_at IS NULL`
    : [];
  if (!stop) return err(404, "That stop isn't on this run any more. Pull down to refresh.");
  const note = String(b.note || "").replace(/\s+/g, " ").trim().slice(0, 300);

  if (b.action === "delivered") {
    if (stop.status === "delivered") return NextResponse.json({ ok: true, already: true });
    if (stop.order_status === "cancelled") return err(409, "The studio cancelled this order. Call them before you leave it.");
    let mediaId = null;
    if (b.photo) {
      const img = decodeImage(b.photo);
      if (!img) return err(400, "That photo couldn't be read. Take it again.");
      if (img.tooBig) return err(413, "That photo is too large. Take it again.");
      let thumb = null;
      if (b.thumb) {
        const t = decodeImage(b.thumb, MAX_THUMB_BYTES);
        if (t && !t.tooBig) thumb = t.b64;
      }
      const w = Number.isFinite(Number(b.width)) ? Math.round(Number(b.width)) : null;
      const h = Number.isFinite(Number(b.height)) ? Math.round(Number(b.height)) : null;
      const [m] = await sql`INSERT INTO media (entity, entity_id, kind, caption, mime, width, height, bytes, data, thumb, token, on_document, created_by, created_by_name)
        VALUES ('order', ${stop.order_id}, 'delivery', ${note}, ${img.mime}, ${w}, ${h}, ${img.bytes}, ${img.b64}, ${thumb}, ${newMediaToken()}, false, NULL, ${who.name})
        RETURNING id`;
      mediaId = m.id;
    }
    const [done] = await sql`UPDATE delivery_stops SET status = 'delivered', done_at = now(), note = ${note}, reason = '',
        media_id = COALESCE(${mediaId}, media_id)
      WHERE id = ${stop.id} AND status <> 'delivered' RETURNING id`;
    if (!done) return NextResponse.json({ ok: true, already: true });
    if (COURIER_NOTE.test(stop.needs_check || "")) await sql`UPDATE orders SET needs_check = '' WHERE id = ${stop.order_id}`;
    await markDelivered(sql, who, stop.order_id);
    await logActivity(sql, who, "status", "order", stop.order_id,
      `delivered order #${stop.order_id}${mediaId ? " with a photo at the door" : ""}${note ? `: “${note}”` : ""} (${run.name})`, { run_id: run.id, media_id: mediaId });
    // the client's delivery note goes now, with the door photo when there is one
    await afterHandover(sql, stop.order_id, { origin: new URL(request.url).origin });
    return NextResponse.json({ ok: true });
  }

  if (b.action === "failed") {
    const reason = FAIL_REASONS.some(([k]) => k === b.reason) ? b.reason : "";
    if (!reason) return err(400, "Pick what happened.");
    if (reason === "other" && note.length < 3) return err(400, "Say what happened, so the studio knows what to do.");
    if (stop.status === "delivered") return err(409, "This one is already marked delivered.");
    await sql`UPDATE delivery_stops SET status = 'failed', reason = ${reason}, note = ${note}, done_at = now() WHERE id = ${stop.id}`;
    const words = `Courier couldn't deliver: ${reasonLabel(reason)}${note ? ` (“${note}”)` : ""}. ${run.name}${run.courier_name ? `, ${run.courier_name}` : ""}.`;
    await sql`UPDATE orders SET needs_check = ${words.slice(0, 300)}, updated_at = now() WHERE id = ${stop.order_id}`;
    await logActivity(sql, who, "status", "order", stop.order_id, `couldn't deliver order #${stop.order_id}: ${reasonLabel(reason)}${note ? `, “${note}”` : ""}`, { run_id: run.id });
    return NextResponse.json({ ok: true });
  }

  if (b.action === "retry") {
    if (stop.status !== "failed") return NextResponse.json({ ok: true, already: true });
    await sql`UPDATE delivery_stops SET status = 'pending', reason = '', note = '', done_at = NULL WHERE id = ${stop.id}`;
    if (COURIER_NOTE.test(stop.needs_check || "")) await sql`UPDATE orders SET needs_check = '' WHERE id = ${stop.order_id}`;
    await logActivity(sql, who, "status", "order", stop.order_id, `is trying order #${stop.order_id} again (${run.name})`, { run_id: run.id });
    return NextResponse.json({ ok: true });
  }

  return err(400, "Unknown action.");
}
