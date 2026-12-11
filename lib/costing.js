/*
 * Recipes, stem varieties, shipments and the buy list against the database.
 * Costs are the studio's own business: they show on staff pages only, never on
 * a client's link.
 */
import { todayISO, addDays } from "./dates.js";
import { cleanLines, recipeCost, recipeForTitle, demand, buyList, spreadShipment, norm, marginOf, round } from "./costing-shared.js";
import { cleanLimits } from "./capacity-shared.js";
import { getLimits, saveLimits } from "./capacity.js";

const ready = () => !!globalThis.__pfSchemaReady8;
const str = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

export async function getRecipes(sql) {
  if (!ready()) return [];
  return sql`SELECT id, product, variant, lines, notes, updated_at FROM recipes WHERE deleted_at IS NULL ORDER BY lower(product), lower(variant)`;
}

export async function getCosting(sql) {
  try {
    const [r] = await sql`SELECT value FROM settings WHERE key = 'costing'`;
    const f = Number(r?.value?.floorPct);
    return { floorPct: Number.isFinite(f) && f >= 0 && f <= 95 ? Math.round(f) : 40 };
  } catch {
    return { floorPct: 40 };
  }
}

export async function saveCosting(sql, next) {
  const f = Math.round(Number(next?.floorPct));
  const value = JSON.stringify({ floorPct: Number.isFinite(f) && f >= 0 && f <= 95 ? f : 40 });
  await sql`INSERT INTO settings (key, value, updated_at) VALUES ('costing', ${value}, now())
    ON CONFLICT (key) DO UPDATE SET value = ${value}, updated_at = now()`;
  return getCosting(sql);
}

/* add or change a recipe; the same product and variant is one recipe */
export async function saveRecipe(sql, user, { id = 0, product, variant = "", lines, notes = "" }) {
  const p = str(product, 120);
  const v = str(variant, 120);
  const l = cleanLines(lines);
  if (!p) throw Object.assign(new Error("Name the product, as it's called on the store or your quotes."), { status: 400 });
  if (!l.length) throw Object.assign(new Error("Add at least one line: a stem, a product or a hard good."), { status: 400 });
  const [clash] = await sql`SELECT id FROM recipes WHERE deleted_at IS NULL AND lower(product) = lower(${p}) AND lower(variant) = lower(${v}) AND id <> ${id || 0}`;
  if (clash && id) throw Object.assign(new Error(`There's already a recipe for ${p}${v ? ` — ${v}` : ""}.`), { status: 409 });
  const target = id || clash?.id || 0;
  if (target) {
    await sql`UPDATE recipes SET product = ${p}, variant = ${v}, lines = ${JSON.stringify(l)}, notes = ${str(notes, 500)},
      updated_by = ${user?.id || null}, updated_at = now() WHERE id = ${target}`;
    return { id: target, created: false };
  }
  const [r] = await sql`INSERT INTO recipes (product, variant, lines, notes, updated_by)
    VALUES (${p}, ${v}, ${JSON.stringify(l)}, ${str(notes, 500)}, ${user?.id || null}) RETURNING id`;
  return { id: r.id, created: true };
}

export async function getVarieties(sql) {
  if (!ready()) return [];
  return sql`SELECT id, name, bunch_size, supplier, notes FROM stem_varieties ORDER BY lower(name)`;
}

export async function saveVariety(sql, { name, bunch_size = null, supplier = "", notes = "" }) {
  const n = str(name, 80);
  if (!n) throw Object.assign(new Error("Name the variety."), { status: 400 });
  const per = Math.round(Number(bunch_size));
  const size = Number.isFinite(per) && per > 0 && per <= 1000 ? per : null;
  const [r] = await sql`INSERT INTO stem_varieties (name, bunch_size, supplier, notes) VALUES (${n}, ${size}, ${str(supplier, 80)}, ${str(notes, 300)})
    ON CONFLICT (lower(name)) DO UPDATE SET bunch_size = EXCLUDED.bunch_size, supplier = EXCLUDED.supplier, notes = EXCLUDED.notes, updated_at = now()
    RETURNING id, (xmax = 0) AS created`;
  return { id: r.id, created: !!r.created };
}

/*
 * A stem's cost: the landed cost of what came in over the last 60 days, weighted
 * by stems; with nothing recent, the last batch that had a cost.
 */
export async function stemCosts(sql) {
  const rows = await sql`SELECT lower(variety) AS k,
      SUM(unit_cost * initial_quantity) FILTER (WHERE intake_date >= ${addDays(todayISO(), -60)}::date) /
        NULLIF(SUM(initial_quantity) FILTER (WHERE intake_date >= ${addDays(todayISO(), -60)}::date), 0) AS recent,
      (ARRAY_AGG(unit_cost ORDER BY intake_date DESC, id DESC))[1] AS last
    FROM inventory_batches WHERE unit_cost IS NOT NULL AND initial_quantity > 0 GROUP BY lower(variety)`;
  return new Map(rows.map((r) => [norm(r.k), round(Number(r.recent ?? r.last), 4)]));
}

export async function stemsOnHand(sql) {
  const rows = await sql`SELECT lower(variety) AS k, SUM(quantity)::int AS n FROM inventory_batches WHERE status = 'available' GROUP BY lower(variety)`;
  return new Map(rows.map((r) => [norm(r.k), r.n]));
}

/* For the quote editor: what each line costs to make and the margin at its price. */
export async function lineCosts(sql, items) {
  if (!ready()) return [];
  const recipes = await getRecipes(sql);
  if (!recipes.length) return [];
  const costs = await stemCosts(sql);
  const { floorPct } = await getCosting(sql);
  const out = [];
  (Array.isArray(items) ? items : []).forEach((it, i) => {
    if (it?.rental_id) return;
    const r = recipeForTitle(recipes, it?.name || "");
    if (!r) return;
    const c = recipeCost(r, recipes, (name) => costs.get(norm(name)) ?? null);
    const price = Number(it?.price) || 0;
    const margin = marginOf(price, c.cost);
    out.push({ key: String(i), recipe: [r.product, r.variant].filter(Boolean).join(" — "), cost: c.cost, unknown: c.unknown, margin, low: margin !== null && margin < floorPct, floor: floorPct });
  });
  return out;
}

/* What the next `days` of booked orders need, and what to buy. */
export async function bookedDemand(sql, days = 14) {
  const from = todayISO();
  const to = addDays(from, days - 1);
  if (!ready()) return { from, to, list: [], noRecipe: [], typed: 0, orders: 0, recipes: 0 };
  const [orders, recipes, onHand, varieties, costs] = await Promise.all([
    sql`SELECT id, lines, items_desc FROM orders WHERE deleted_at IS NULL AND delivery_date BETWEEN ${from} AND ${to}
        AND status NOT IN ('cancelled', 'delivered', 'picked_up')`,
    getRecipes(sql),
    stemsOnHand(sql),
    getVarieties(sql),
    stemCosts(sql),
  ]);
  const d = demand(orders, recipes);
  const bunches = new Map(varieties.filter((v) => v.bunch_size).map((v) => [norm(v.name), v.bunch_size]));
  return {
    from, to, orders: orders.length, recipes: recipes.length, typed: d.typed,
    list: buyList(d.need, onHand, bunches, costs),
    noRecipe: [...d.noRecipe.entries()].map(([name, qty]) => ({ name, qty })).sort((a, b) => b.qty - a.qty),
  };
}

/* Spread a shipment's fees over its batches; the batches' cost per stem becomes landed. */
export async function applyShipment(sql, shipmentId) {
  const [s] = await sql`SELECT * FROM shipments WHERE id = ${shipmentId}`;
  const batches = await sql`SELECT id, initial_quantity, COALESCE(farm_unit_cost, unit_cost) AS farm FROM inventory_batches WHERE shipment_id = ${shipmentId}`;
  if (!s || s.deleted_at) {
    await sql`UPDATE inventory_batches SET unit_cost = farm_unit_cost WHERE shipment_id = ${shipmentId} AND farm_unit_cost IS NOT NULL`;
    await sql`UPDATE inventory_batches SET shipment_id = NULL, farm_unit_cost = NULL WHERE shipment_id = ${shipmentId}`;
    return [];
  }
  const spread = spreadShipment(batches.map((b) => ({ id: b.id, stems: b.initial_quantity, farm: b.farm })), s, s.spread);
  for (const b of spread) {
    await sql`UPDATE inventory_batches SET farm_unit_cost = ${b.farm}, unit_cost = ${b.landed} WHERE id = ${b.id}`;
  }
  return spread;
}

/*
 * Rows pasted from the fill-in sheet, saved: recipes replace a recipe with the
 * same product and variant, varieties and rentals update by name, limits by label.
 */
export async function importSheet(sql, user, parsed) {
  const out = { recipes: 0, stems: 0, rentals: 0, limits: 0 };
  for (const r of parsed.recipes || []) { await saveRecipe(sql, user, r); out.recipes++; }
  for (const v of parsed.stems || []) { await saveVariety(sql, v); out.stems++; }
  for (const r of parsed.rentals || []) {
    const [cur] = await sql`SELECT id FROM rental_items WHERE deleted_at IS NULL AND lower(name) = lower(${str(r.name, 80)})`;
    if (cur) {
      await sql`UPDATE rental_items SET quantity = ${r.quantity}, days_before = ${r.days_before}, days_after = ${r.days_after},
        price = ${r.price}, notes = ${str(r.notes, 300)} WHERE id = ${cur.id}`;
    } else {
      await sql`INSERT INTO rental_items (name, quantity, days_before, days_after, price, notes)
        VALUES (${str(r.name, 80)}, ${r.quantity}, ${r.days_before}, ${r.days_after}, ${r.price}, ${str(r.notes, 300)})`;
    }
    out.rentals++;
  }
  if ((parsed.limits || []).length) {
    const current = await getLimits(sql);
    const incoming = cleanLimits(parsed.limits.map((l, i) => ({ ...l, id: `s${Date.now().toString(36)}${i}` })));
    const merged = [...current.filter((c) => !incoming.some((n) => norm(n.label) === norm(c.label))), ...incoming];
    await saveLimits(sql, merged);
    out.limits = incoming.length;
  }
  return out;
}
