import { route, fail, str, int } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { isoDate, todayISO } from "@/lib/dates";
import { parseSheet } from "@/lib/costing-shared.js";
import { saveRecipe, saveVariety, saveCosting, applyShipment, importSheet } from "@/lib/costing.js";

export const dynamic = "force-dynamic";

const money = (v) => Math.max(0, Math.round((Number(v) || 0) * 100) / 100);
const ready = () => { if (!globalThis.__pfSchemaReady8) fail(503, "The app is still updating. Try again in a minute."); };
const wrap = async (fn) => { try { return await fn(); } catch (e) { if (e.status) fail(e.status, e.message); throw e; } };

/*
 * POST { action, ... } — recipes, stem varieties, shipments, the margin floor and
 * the fill-in sheet:
 *   recipe.save { id?, product, variant, lines, notes }   recipe.delete { id }
 *   variety.save { name, bunch_size, supplier, notes }    variety.delete { id }
 *   shipment.save { received_date, supplier, reference, freight, customs, broker, other, spread, batch_ids }
 *   shipment.delete { id }
 *   floor.save { floorPct }
 *   import.preview { text }   import.commit { text }
 */
export const POST = route(async ({ sql, user, body }) => {
  ready();
  switch (body.action) {
    case "recipe.save": {
      const r = await wrap(() => saveRecipe(sql, user, body));
      await logActivity(sql, user, r.created ? "created" : "updated", "settings", null, `${r.created ? "added" : "changed"} the recipe for ${str(body.product, 120)}${body.variant ? ` — ${str(body.variant, 120)}` : ""}`);
      return { ok: true, ...r };
    }
    case "recipe.delete": {
      const [r] = await sql`UPDATE recipes SET deleted_at = now() WHERE id = ${int(body.id)} AND deleted_at IS NULL RETURNING product, variant`;
      if (!r) fail(404, "That recipe was already deleted.");
      await logActivity(sql, user, "deleted", "settings", null, `removed the recipe for ${r.product}${r.variant ? ` — ${r.variant}` : ""}`);
      return { ok: true };
    }
    case "variety.save": {
      const r = await wrap(() => saveVariety(sql, body));
      return { ok: true, ...r };
    }
    case "variety.delete": {
      await sql`DELETE FROM stem_varieties WHERE id = ${int(body.id)}`;
      return { ok: true };
    }
    case "shipment.save": {
      const date = isoDate(body.received_date) || todayISO();
      const ids = [...new Set((Array.isArray(body.batch_ids) ? body.batch_ids : []).map((x) => parseInt(x, 10)).filter((n) => n > 0))];
      if (!ids.length) fail(400, "Tick the batches that came in this shipment.");
      const [s] = await sql`INSERT INTO shipments (received_date, supplier, reference, freight, customs, broker, other, spread, notes, created_by)
        VALUES (${date}, ${str(body.supplier, 80)}, ${str(body.reference, 80)}, ${money(body.freight)}, ${money(body.customs)},
                ${money(body.broker)}, ${money(body.other)}, ${body.spread === "value" ? "value" : "stems"}, ${str(body.notes, 300)}, ${user.id})
        RETURNING id`;
      // a batch belongs to one shipment; moving it takes it out of the old one
      const moved = await sql`SELECT DISTINCT shipment_id FROM inventory_batches WHERE id = ANY(${ids}::int[]) AND shipment_id IS NOT NULL`;
      await sql`UPDATE inventory_batches SET shipment_id = ${s.id} WHERE id = ANY(${ids}::int[])`;
      for (const m of moved) await applyShipment(sql, m.shipment_id);
      const spread = await applyShipment(sql, s.id);
      const fees = money(body.freight) + money(body.customs) + money(body.broker) + money(body.other);
      await logActivity(sql, user, "created", "inventory", null, `logged a shipment${body.supplier ? ` from ${str(body.supplier, 80)}` : ""}: $${fees.toFixed(2)} in fees over ${ids.length} batch${ids.length === 1 ? "" : "es"}`);
      return { ok: true, id: s.id, batches: spread };
    }
    case "shipment.delete": {
      const [s] = await sql`UPDATE shipments SET deleted_at = now() WHERE id = ${int(body.id)} AND deleted_at IS NULL RETURNING id, supplier`;
      if (!s) fail(404, "That shipment was already deleted.");
      await applyShipment(sql, s.id); // batches go back to their farm price
      await logActivity(sql, user, "deleted", "inventory", null, `removed a shipment${s.supplier ? ` from ${s.supplier}` : ""}; its batches are back to the farm price`);
      return { ok: true };
    }
    case "floor.save": {
      const next = await saveCosting(sql, { floorPct: body.floorPct });
      await logActivity(sql, user, "updated", "settings", null, `set the margin warning to ${next.floorPct}%`);
      return { ok: true, ...next };
    }
    case "import.preview": {
      const p = parseSheet(String(body.text || "").slice(0, 500000));
      return { ok: true, recipes: p.recipes.length, lines: p.recipes.reduce((s, r) => s + r.lines.length, 0), stems: p.stems.length, rentals: p.rentals.length, limits: p.limits.length, ignored: p.ignored, sample: p.recipes.slice(0, 3).map((r) => `${r.product}${r.variant ? ` — ${r.variant}` : ""}`) };
    }
    case "import.commit": {
      const p = parseSheet(String(body.text || "").slice(0, 500000));
      if (!p.recipes.length && !p.stems.length && !p.rentals.length && !p.limits.length) {
        fail(400, "Nothing to bring in. Copy a whole tab from the fill-in sheet, header row included, and paste it here.");
      }
      const r = await wrap(() => importSheet(sql, user, p));
      await logActivity(sql, user, "updated", "settings", null, `brought in the fill-in sheet: ${r.recipes} recipes, ${r.stems} varieties, ${r.rentals} rentals, ${r.limits} limits`);
      return { ok: true, ...r };
    }
    default:
      fail(400, "Unknown action.");
  }
});
