/*
 * End-to-end checks for recipes, landed cost and the buy list, against a running
 * app and the local database: bringing in the fill-in sheet, a shipment's fees in
 * the cost per stem, costs and margins on quotes (and never on the client's copy),
 * and the Planner's list of stems to buy for booked orders.
 *
 *   ADMIN_EMAIL=... ADMIN_PASSWORD=... ADMIN_TOTP=... node scripts/e2e-costing.mjs
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { BASE, refuseProduction, owner } from "./e2e-helpers.mjs";

refuseProduction();
const tag = Date.now().toString(36);
let passed = 0;
async function check(name, fn) {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
}
function q(sqlText) {
  const out = execFileSync("psql", ["-h", process.env.PGHOST || "/tmp", "-U", "postgres", "-d", process.env.PGDB || "pf", "-tA", "-c",
    `SELECT COALESCE(json_agg(t), '[]'::json) FROM (${sqlText}) t`], { encoding: "utf8" });
  return JSON.parse(out.trim() || "[]");
}
const ip = () => `203.0.113.${1 + Math.floor(Math.random() * 250)}`;
const pub = async (path, body) => {
  const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip() }, body: JSON.stringify(body || {}) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
const page = async (path) => (await (await fetch(`${BASE}${path}`)).text()).replace(/<!-- -->/g, "");
const fp = (html) => (html.match(/fingerprint\\?":\\?"([a-f0-9]{64})/) || [])[1];
const visible = (html) => String(html).replace(/<!-- -->/g, "").replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const has = (html, re) => assert.ok(re.test(html), `expected ${re} in: …${visible(html).slice(0, 1200)}`);
const today = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
const addDays = (iso, n) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const longDay = (iso) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }); };

const admin = await owner();
const cost = (body) => admin("POST", "/api/costing", body);
const settings0 = (await admin("GET", "/api/settings")).data;
const limits0 = q(`SELECT value FROM settings WHERE key = 'date_limits'`)[0]?.value?.rules || [];
const floor0 = q(`SELECT value FROM settings WHERE key = 'costing'`)[0]?.value?.floorPct ?? 40;
await admin("POST", "/api/settings", { payments: { signing: true, cards: false } });

const ROSE = `Rose red ${tag}`;
const BB = `Babys breath ${tag}`;
const PRODUCT = `Rose Bouquet ${tag}`;
const sheet = [
  "Product\tVariant\tKind\tItem\tQty\tUnit cost\tNotes",
  `${PRODUCT}\tDozen\tstem\t${ROSE}\t12\t\t`,
  `${PRODUCT}\tDozen\tstem\t${BB}\t3\t\tconfirm`,
  `${PRODUCT}\tDozen\tgood\tKraft wrap\t1\t1.50\t`,
  `${PRODUCT}\tHalf dozen\tstem\t${ROSE}\t6\t\t`,
  `Wedding Box ${tag}\tL\tstem\t${ROSE}\t\t\tto fill in`,
  "",
  "Variety\tStems per bunch\tSupplier\tNotes",
  `${ROSE}\t25\tFarm Direct\t`,
  `${BB}\t10\t\t`,
  "Item\tHow many you own\tDays blocked before\tDays blocked after\tRental price\tNotes",
  `Bloom Bar ${tag}\t1\t1\t1\t650\t`,
  "Limit\tCounts\tWords to match\tPeriod\tMax\tNotes",
  `Boxes ${tag}\titems\tWedding Box ${tag}\tday\t10\t`,
].join("\n");

try {
  await check("the fill-in sheet is read tab by tab, then brought in: recipes, varieties, rentals and limits", async () => {
    const p = await cost({ action: "import.preview", text: sheet });
    assert.equal(p.status, 200, JSON.stringify(p.data));
    assert.deepEqual([p.data.recipes, p.data.lines, p.data.stems, p.data.rentals, p.data.limits, p.data.ignored], [2, 4, 2, 1, 1, 1]);
    const c = await cost({ action: "import.commit", text: sheet });
    assert.equal(c.status, 200, JSON.stringify(c.data));
    const [r] = q(`SELECT lines FROM recipes WHERE product = '${PRODUCT}' AND variant = 'Dozen' AND deleted_at IS NULL`);
    assert.deepEqual(r.lines.map((l) => [l.kind, l.item, l.qty]), [["stem", ROSE, 12], ["stem", BB, 3], ["good", "Kraft wrap", 1]]);
    assert.equal(q(`SELECT bunch_size FROM stem_varieties WHERE name = '${ROSE}'`)[0].bunch_size, 25);
    assert.equal(q(`SELECT quantity FROM rental_items WHERE name = 'Bloom Bar ${tag}' AND deleted_at IS NULL`)[0].quantity, 1);
    assert.ok(q(`SELECT value FROM settings WHERE key = 'date_limits'`)[0].value.rules.some((l) => l.label === `Boxes ${tag}`));
    // bringing it in again replaces, it doesn't duplicate
    await cost({ action: "import.commit", text: sheet });
    assert.equal(q(`SELECT COUNT(*)::int AS n FROM recipes WHERE product = '${PRODUCT}' AND deleted_at IS NULL`)[0].n, 2);
    assert.equal(q(`SELECT COUNT(*)::int AS n FROM rental_items WHERE name = 'Bloom Bar ${tag}' AND deleted_at IS NULL`)[0].n, 1);
    const nothing = await cost({ action: "import.commit", text: "hello\nworld" });
    assert.equal(nothing.status, 400);
  });

  let shipment;
  await check("a shipment's fees go into the cost per stem, and come out again if it's removed", async () => {
    const a = await admin("POST", "/api/inventory", { variety: ROSE, quantity: 30, unit_cost: 0.8, intake_date: today, source: "Farm Direct" });
    const b = await admin("POST", "/api/inventory", { variety: BB, quantity: 10, unit_cost: 2, intake_date: today });
    assert.equal(a.status, 200, JSON.stringify(a.data));
    const ids = q(`SELECT id FROM inventory_batches WHERE variety IN ('${ROSE}', '${BB}') ORDER BY id`).map((x) => x.id);
    const s = await cost({ action: "shipment.save", received_date: today, supplier: "Farm Direct", freight: 30, customs: 10, spread: "stems", batch_ids: ids });
    assert.equal(s.status, 200, JSON.stringify(s.data));
    shipment = s.data.id;
    // $40 over 40 stems: a dollar a stem
    assert.deepEqual(q(`SELECT unit_cost::float AS c, farm_unit_cost::float AS f FROM inventory_batches WHERE id = ANY(ARRAY[${ids}]) ORDER BY id`).map((x) => [x.c, x.f]), [[1.8, 0.8], [3, 2]]);
    const raw = (await admin("GET", "/inventory?tab=costs")).data;
    const html = visible(raw);
    has(html, new RegExp(`${ROSE} Farm Direct \\$1\\.80 30`));
    assert.ok(new RegExp(`aria-label="Stems per bunch of ${ROSE}" value="25"`).test(raw), "bunch size shows in its box");
    has(html, /\$40\.00 in fees over 2 batches \(40 stems\), \$1\.00 a stem/);
    void b;
  });

  let quoteId;
  await check("quotes show what each line costs to make and its margin, warning under the floor", async () => {
    await cost({ action: "floor.save", floorPct: 40 });
    const items = [
      { name: `${PRODUCT} — Dozen / Red`, qty: 1, price: 85 },
      { name: `${PRODUCT} (Half dozen)`, qty: 1, price: 14 },
      { name: "Something else", qty: 1, price: 10 },
    ];
    const c = await admin("POST", "/api/capacity", { event_date: "", items });
    assert.equal(c.status, 200);
    const [dozen, half] = c.data.costs;
    // 12 × 1.80 + 3 × 3.00 + 1.50
    assert.deepEqual([dozen.key, dozen.cost, dozen.margin, dozen.low], ["0", 32.1, 62, false]);
    assert.deepEqual([half.key, half.cost, half.margin, half.low], ["1", 10.8, 23, true]);
    assert.equal(c.data.costs.length, 2, "a line without a recipe has no cost");
    // the client's copy never shows costs
    const r = await admin("POST", "/api/invoices", {
      kind: "quote", customer_name: `Costing ${tag}`, customer_email: `${tag}-cost@example.com`, items: [{ name: `${PRODUCT} — Dozen / Red`, qty: 4, price: 85 }],
      tax_rate: 13, deposit_pct: 0, event_date: longDay(addDays(today, 3)), due_date: addDays(today, 20),
    });
    quoteId = r.data.id;
    await admin("PATCH", "/api/invoices", { id: quoteId, status: "sent" });
    const link = await page(`/i/${r.data.token}`);
    assert.ok(!/32\.10|Costs .* to make|margin/i.test(visible(link)), "no cost or margin on the client's page");
    const s = await pub(`/api/public/quotes/${r.data.token}/sign`, { name: `Costing ${tag}`, agree: true, fingerprint: fp(link) });
    assert.equal(s.status, 200, JSON.stringify(s.data));
  });

  await check("the Planner turns booked orders into stems to buy, in whole bunches, with what it couldn't count", async () => {
    const orderId = q(`SELECT order_id FROM invoices WHERE id = ${quoteId}`)[0].order_id;
    assert.deepEqual(q(`SELECT lines FROM orders WHERE id = ${orderId}`)[0].lines.map((l) => [l.title, l.qty]), [[`${PRODUCT} — Dozen / Red`, 4]]);
    await admin("POST", "/api/orders", { customer_name: `Typed ${tag}`, delivery_date: addDays(today, 2), items_desc: "A big arrangement", fulfillment_type: "pickup", total: 80 });
    const html = visible((await admin("GET", "/planner")).data);
    has(html, /To buy for the next two weeks/);
    // 4 dozen: 48 roses (30 on hand → 18 short → 1 bunch of 25 at $1.80) and 12 baby's breath (10 on hand → 2 short → 1 bunch of 10 at $3.00)
    has(html, new RegExp(`${ROSE} 48 30 18 1 bunch \\(25 stems\\) \\$45\\.00`));
    has(html, new RegExp(`${BB} 12 10 2 1 bunch \\(10 stems\\) \\$30\\.00`));
    has(html, /typed in by hand without lines/);
  });

  await check("recipes need a product and a line; a deleted recipe stops costing", async () => {
    assert.equal((await cost({ action: "recipe.save", product: "", lines: [{ kind: "stem", item: "x", qty: 1 }] })).status, 400);
    assert.equal((await cost({ action: "recipe.save", product: `Empty ${tag}`, lines: [] })).status, 400);
    const saved = await cost({ action: "recipe.save", product: `Peony Vase ${tag}`, variant: "", lines: [{ kind: "stem", item: `Peony ${tag}`, qty: 5 }, { kind: "good", item: "Vase", qty: 1, unit_cost: 7 }] });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    const dupe = await cost({ action: "recipe.save", id: q(`SELECT id FROM recipes WHERE product = '${PRODUCT}' AND variant = 'Dozen' AND deleted_at IS NULL`)[0].id, product: `Peony Vase ${tag}`, variant: "", lines: [{ kind: "stem", item: "Peony", qty: 1 }] });
    assert.equal(dupe.status, 409, "renaming onto another recipe is refused");
    const c1 = await admin("POST", "/api/capacity", { items: [{ name: `Peony Vase ${tag}`, qty: 1, price: 40 }] });
    assert.deepEqual(c1.data.costs[0].unknown, [`Peony ${tag}`]);
    assert.equal(c1.data.costs[0].cost, 7);
    assert.equal((await cost({ action: "recipe.delete", id: saved.data.id })).status, 200);
    const c2 = await admin("POST", "/api/capacity", { items: [{ name: `Peony Vase ${tag}`, qty: 1, price: 40 }] });
    assert.equal(c2.data.costs.length, 0);
  });

  await check("correcting a batch's price on Stems keeps its share of the shipment's fees", async () => {
    const [rose] = q(`SELECT id, intake_date::text AS d FROM inventory_batches WHERE variety = '${ROSE}'`);
    const r = await admin("PATCH", "/api/inventory", { id: rose.id, edit: true, variety: ROSE, quantity: 30, unit_cost: 0.9, intake_date: rose.d, source: "Farm Direct" });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(q(`SELECT unit_cost::float AS c, farm_unit_cost::float AS f FROM inventory_batches WHERE id = ${rose.id}`).map((x) => [x.c, x.f]), [[1.9, 0.9]]);
    has(visible((await admin("GET", "/inventory")).data), /\$1\.90 a stem landed/);
  });

  await check("removing the shipment puts the farm price back", async () => {
    assert.equal((await cost({ action: "shipment.delete", id: shipment })).status, 200);
    assert.deepEqual(q(`SELECT unit_cost::float AS c, farm_unit_cost, shipment_id FROM inventory_batches WHERE variety IN ('${ROSE}', '${BB}') ORDER BY id`).map((x) => [x.c, x.farm_unit_cost, x.shipment_id]), [[0.9, null, null], [2, null, null]]);
  });
} finally {
  // put things back, even when a check fails
  await admin("POST", "/api/settings", { limits: limits0 });
  await cost({ action: "floor.save", floorPct: floor0 });
  await admin("POST", "/api/settings", { payments: { signing: settings0.payments.signing, cards: settings0.payments.cards } });
}
console.log(`\n${passed} recipe and cost checks passed`);
