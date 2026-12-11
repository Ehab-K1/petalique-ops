/*
 * What a product really costs: recipes (stems, other products, hard goods),
 * landed stem cost (the farm price plus a share of freight, customs, broker and
 * other fees), and what booked orders need from the cooler. Pure rules shared by
 * the pages, the API and the tests; no database here.
 */

export const norm = (s) => String(s || "").toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
const num = (v) => {
  const n = Number(String(v ?? "").replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
export const round = (n, d = 2) => Math.round((Number(n) || 0) * 10 ** d) / 10 ** d;

/* "Rose Bouquet — Dozen / Red" or "Rose Bouquet - Dozen" → product and variant */
export function splitTitle(title) {
  const t = String(title || "").trim();
  const m = t.match(/^(.+?)\s+[—–-]\s+(.+)$/);
  if (m) return { product: m[1].trim(), variant: m[2].trim() };
  const p = t.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  if (p) return { product: p[1].trim(), variant: p[2].trim() };
  return { product: t, variant: "" };
}

/*
 * The recipe for a product and variant: the same variant, else the longest
 * variant the real one starts with ("Dozen" covers "Dozen / Red"), else the
 * product's recipe for any variant.
 */
export function findRecipe(recipes, product, variant = "") {
  const p = norm(product);
  const v = norm(variant);
  const mine = recipes.filter((r) => norm(r.product) === p);
  if (!mine.length) return null;
  const exact = mine.find((r) => norm(r.variant) === v);
  if (exact) return exact;
  const prefixed = mine.filter((r) => norm(r.variant) && v.startsWith(norm(r.variant))).sort((a, b) => norm(b.variant).length - norm(a.variant).length);
  if (prefixed.length) return prefixed[0];
  return mine.find((r) => !norm(r.variant)) || null;
}

/* a quote line or order line → its recipe */
export function recipeForTitle(recipes, title, variant = "") {
  if (variant) return findRecipe(recipes, title, variant);
  const direct = findRecipe(recipes, title, "");
  if (direct) return direct;
  const s = splitTitle(title);
  return s.variant ? findRecipe(recipes, s.product, s.variant) : null;
}

export const KINDS = ["stem", "product", "good"];

export function cleanLines(lines) {
  return (Array.isArray(lines) ? lines : [])
    .map((l) => ({
      kind: KINDS.includes(l?.kind) ? l.kind : "stem",
      item: String(l?.item || "").replace(/\s+/g, " ").trim().slice(0, 120),
      qty: Math.max(0, round(num(l?.qty), 3)),
      unit_cost: l?.unit_cost === "" || l?.unit_cost === null || l?.unit_cost === undefined ? null : Math.max(0, round(num(l.unit_cost), 4)),
    }))
    .filter((l) => l.item && l.qty > 0)
    .slice(0, 60);
}

/*
 * Everything one of a product takes, flattened: stems by variety and hard goods,
 * with products inside it opened up (a bundle's pieces). Loops and missing
 * pieces are reported, not followed.
 */
export function expand(recipe, recipes, times = 1, seen = new Set(), out = { stems: new Map(), goods: [], missing: [] }) {
  if (!recipe) return out;
  const key = `${norm(recipe.product)}|${norm(recipe.variant)}`;
  if (seen.has(key) || seen.size > 6) { out.missing.push(`${recipe.product} (loops)`); return out; }
  const next = new Set(seen).add(key);
  for (const l of recipe.lines || []) {
    const q = l.qty * times;
    if (l.kind === "stem") {
      const k = norm(l.item);
      const cur = out.stems.get(k) || { name: l.item, qty: 0, unit_cost: l.unit_cost };
      cur.qty += q;
      if (cur.unit_cost === null || cur.unit_cost === undefined) cur.unit_cost = l.unit_cost;
      out.stems.set(k, cur);
    } else if (l.kind === "good") {
      out.goods.push({ name: l.item, qty: q, unit_cost: l.unit_cost });
    } else {
      const inner = recipeForTitle(recipes, l.item);
      if (inner) expand(inner, recipes, q, next, out);
      else out.missing.push(l.item);
    }
  }
  return out;
}

/*
 * What one costs to make. Stems use the studio's landed cost per stem for the
 * variety (a cost typed on the recipe line wins when there's none); hard goods
 * use the cost on their line. Anything without a cost is listed as unknown.
 */
export function recipeCost(recipe, recipes, stemCost = () => null) {
  const e = expand(recipe, recipes);
  let cost = 0;
  const unknown = [...e.missing];
  for (const s of e.stems.values()) {
    const c = stemCost(s.name) ?? s.unit_cost;
    if (c === null || c === undefined) unknown.push(s.name);
    else cost += c * s.qty;
  }
  for (const g of e.goods) {
    if (g.unit_cost === null || g.unit_cost === undefined) unknown.push(g.name);
    else cost += g.unit_cost * g.qty;
  }
  return { cost: round(cost), unknown: [...new Set(unknown)], stems: [...e.stems.values()] };
}

export const marginOf = (price, cost) => (price > 0 ? round(((price - cost) / price) * 100, 0) : null);

/* ---------- landed cost ---------- */

/*
 * A shipment's fees shared over its batches, by stems or by value, added to
 * each batch's farm price per stem.
 */
export function spreadShipment(batches, fees, spread = "stems") {
  const extra = ["freight", "customs", "broker", "other"].reduce((s, k) => s + Math.max(0, num(fees?.[k])), 0);
  const stems = batches.reduce((s, b) => s + Math.max(0, num(b.stems)), 0);
  const value = batches.reduce((s, b) => s + Math.max(0, num(b.stems)) * Math.max(0, num(b.farm)), 0);
  return batches.map((b) => {
    const n = Math.max(0, num(b.stems));
    // no farm price: the stems still take their share of the fees, but what one costs stays unknown
    const farm = b.farm === null || b.farm === undefined || b.farm === "" ? null : Math.max(0, num(b.farm));
    let share = 0;
    if (extra > 0 && n > 0) {
      if (spread === "value" && value > 0) share = (extra * ((n * (farm || 0)) / value)) / n;
      else if (stems > 0) share = extra / stems;
    }
    return { id: b.id, farm, landed: farm === null ? null : round(farm + share, 4), share: round(share, 4) };
  });
}

/* ---------- what booked orders need ---------- */

/*
 * Stems the orders need, by variety, from their lines and the recipes. Lines
 * without a recipe and orders typed by hand (no lines) are counted separately.
 */
export function demand(orders, recipes) {
  const need = new Map();
  const noRecipe = new Map();
  let typed = 0;
  for (const o of orders) {
    const lines = Array.isArray(o.lines) ? o.lines : [];
    if (!lines.length) { typed++; continue; }
    for (const l of lines) {
      const qty = Number(l.qty) || 0;
      if (qty <= 0 || l.rental_id) continue;
      const r = recipeForTitle(recipes, l.title || l.name, l.variant || "");
      if (!r) {
        const k = [l.title || l.name, l.variant].filter(Boolean).join(" — ");
        noRecipe.set(k, (noRecipe.get(k) || 0) + qty);
        continue;
      }
      const e = expand(r, recipes, qty);
      for (const s of e.stems.values()) {
        const k = norm(s.name);
        const cur = need.get(k) || { name: s.name, qty: 0 };
        cur.qty += s.qty;
        need.set(k, cur);
      }
    }
  }
  return { need, noRecipe, typed };
}

/* need minus on hand, rounded up to whole bunches where the bunch size is known */
export function buyList(need, onHand = new Map(), bunches = new Map(), costs = new Map()) {
  const out = [];
  for (const [k, n] of need) {
    const have = Math.max(0, Number(onHand.get(k)) || 0);
    const short = Math.max(0, Math.ceil(n.qty - have));
    const per = Number(bunches.get(k)) || 0;
    const bunchCount = per > 0 ? Math.ceil(short / per) : null;
    const buy = per > 0 ? bunchCount * per : short;
    const unit = costs.get(k);
    out.push({
      key: k, name: n.name, need: Math.ceil(n.qty), have, short, per: per || null, bunches: bunchCount, buy,
      cost: unit === null || unit === undefined ? null : round(buy * unit),
    });
  }
  return out.sort((a, b) => (b.short > 0) - (a.short > 0) || b.short - a.short || a.name.localeCompare(b.name));
}

/* ---------- the fill-in sheet ---------- */

const HEADS = {
  recipes: ["product", "variant", "kind", "item", "qty"],
  stems: ["variety", "stems per bunch"],
  rentals: ["item", "how many you own"],
  limits: ["limit", "counts", "words to match", "period", "max"],
};

function splitRow(line, sep) {
  if (sep === "\t") return line.split("\t").map((c) => c.trim());
  // CSV with quotes
  const out = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function sectionOf(cells) {
  const h = cells.map(norm);
  for (const [name, need] of Object.entries(HEADS)) {
    if (need.every((n) => h.includes(n))) return { name, cols: h };
  }
  return null;
}

/*
 * Rows pasted from the fill-in sheet: any of its tabs, one after another, found
 * by their header rows. Rows the sheet marks as examples ("to check", "confirm")
 * still come in; empty rows don't.
 */
export function parseSheet(text) {
  const raw = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  const sep = raw.some((l) => l.includes("\t")) ? "\t" : ",";
  const out = { recipes: [], stems: [], rentals: [], limits: [], ignored: 0 };
  let section = null;
  const byKey = new Map();
  for (const line of raw) {
    if (!line.trim()) continue;
    const cells = splitRow(line, sep);
    const head = sectionOf(cells);
    if (head) { section = head; continue; }
    if (!section) { out.ignored++; continue; }
    const get = (name) => { const i = section.cols.indexOf(name); return i >= 0 ? (cells[i] || "").trim() : ""; };
    if (section.name === "recipes") {
      const product = get("product");
      const item = get("item");
      const qty = num(get("qty"));
      if (!product || !item || !(qty > 0)) { out.ignored++; continue; }
      const variant = get("variant");
      const key = `${norm(product)}|${norm(variant)}`;
      if (!byKey.has(key)) {
        const r = { product, variant, lines: [] };
        byKey.set(key, r);
        out.recipes.push(r);
      }
      const kind = norm(get("kind"));
      byKey.get(key).lines.push({
        kind: KINDS.includes(kind) ? kind : "stem", item, qty,
        unit_cost: get("unit cost") === "" ? null : num(get("unit cost")),
      });
    } else if (section.name === "stems") {
      const name = get("variety");
      if (!name) { out.ignored++; continue; }
      const per = Math.round(num(get("stems per bunch")));
      out.stems.push({ name, bunch_size: per > 0 ? per : null, supplier: get("supplier"), notes: get("notes") });
    } else if (section.name === "rentals") {
      const name = get("item");
      if (!name) { out.ignored++; continue; }
      out.rentals.push({
        name, quantity: Math.max(1, Math.round(num(get("how many you own"))) || 1),
        days_before: Math.max(0, Math.round(num(get("days blocked before")))),
        days_after: get("days blocked after") === "" ? 1 : Math.max(0, Math.round(num(get("days blocked after")))),
        price: get("rental price") === "" ? null : num(get("rental price")), notes: get("notes"),
      });
    } else if (section.name === "limits") {
      const label = get("limit");
      const max = Math.round(num(get("max")));
      if (!label || !(max >= 1)) { out.ignored++; continue; }
      out.limits.push({ label, counts: norm(get("counts")) === "events" ? "events" : "items", words: get("words to match") || label, period: norm(get("period")) || "day", max });
    }
  }
  for (const r of out.recipes) r.lines = cleanLines(r.lines);
  out.recipes = out.recipes.filter((r) => r.lines.length);
  return out;
}
