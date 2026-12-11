/*
 * End-to-end checks for orders from the online store, against a running app and
 * the local database: signed notifications in, one order per store order, edits
 * that respect the team's own changes, payments, refunds, cancellations, in-person
 * sales, the sample order button and the cards page.
 *
 *   SHOPIFY_WEBHOOK_SECRET=shpss_... npx next dev
 *   SHOPIFY_WEBHOOK_SECRET=shpss_... ADMIN_EMAIL=... ADMIN_PASSWORD=... ADMIN_TOTP=... node scripts/e2e-shopify.mjs
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { BASE, refuseProduction, owner } from "./e2e-helpers.mjs";
import { signShopifyBody } from "../lib/shopify/parse.js";

refuseProduction();
const SECRET = process.env.SHOPIFY_WEBHOOK_SECRET || "shpss_local_e2e_secret_0123456789abcdef";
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
function exec(sqlText) {
  return execFileSync("psql", ["-h", process.env.PGHOST || "/tmp", "-U", "postgres", "-d", process.env.PGDB || "pf", "-tA", "-c", sqlText], { encoding: "utf8" }).trim();
}
let hookN = 0;
async function notify(topic, order, { secret = SECRET, id, shop = "e2e-store.myshopify.com" } = {}) {
  const raw = JSON.stringify(order);
  const r = await fetch(`${BASE}/api/webhooks/shopify`, {
    method: "POST",
    headers: {
      "content-type": "application/json", "x-shopify-topic": topic, "x-shopify-shop-domain": shop,
      "x-shopify-webhook-id": id || `${tag}-${++hookN}`, "x-shopify-hmac-sha256": signShopifyBody(raw, secret),
    },
    body: raw,
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

const storeId = Number(`77${Date.now()}`.slice(0, 15));
const order = (over = {}) => ({
  id: storeId, name: `#E${tag}`, created_at: new Date().toISOString(), processed_at: new Date().toISOString(),
  email: `${tag}@example.com`, financial_status: "paid", total_price: "106.22", current_total_price: "106.22",
  total_tax: "12.22", current_total_tax: "12.22", total_outstanding: "0.00", source_name: "web",
  customer: { first_name: "Store", last_name: `Buyer ${tag}`, phone: "" },
  shipping_address: { first_name: "Rania", last_name: tag, address1: "1 Square One Dr", city: "Mississauga", province_code: "ON", zip: "L5B 2C9", phone: "905-555-0199" },
  shipping_lines: [{ title: "Local delivery", code: "Local Delivery" }],
  line_items: [{ title: "Rose Bouquet", variant_title: "Dozen / Red", quantity: 1, price: "55.00",
    properties: [{ name: "Pickup or delivery date", value: "2027-03-05" }, { name: "Card message", value: `Thinking of you ${tag}` }] },
  { title: "Forever Rose", variant_title: "Default Title", quantity: 1, price: "29.00", properties: [] }],
  refunds: [],
  ...over,
});

const admin = await owner();
const settingsBefore = (await admin("GET", "/api/settings")).data;
await admin("POST", "/api/settings", { shopify: { enabled: true, pos: true } });
const page = async (path) => String((await admin("GET", path)).data).replace(/<!-- -->/g, "");

await check("an unsigned or wrongly signed notification is refused and records nothing", async () => {
  const bad = await notify("orders/create", order(), { secret: "not-the-key-0123456789abcdef" });
  assert.equal(bad.status, 401);
  assert.equal(q(`SELECT id FROM orders WHERE external_ref = 'shopify:${storeId}'`).length, 0);
});

let orderId;
await check("a store order lands on the board once, with recipient, day, card, lines and payment", async () => {
  const r = await notify("orders/create", order());
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.action, "created");
  orderId = r.data.orderId;
  const [o] = q(`SELECT * FROM orders WHERE id = ${orderId}`);
  assert.equal(o.source, "shopify");
  assert.equal(o.external_name, `#E${tag}`);
  assert.equal(o.delivery_date, "2027-03-05");
  assert.equal(o.fulfillment_type, "delivery");
  assert.equal(o.recipient_name, `Rania ${tag}`);
  assert.equal(o.recipient_phone, "905-555-0199");
  assert.equal(o.card_message, `Thinking of you ${tag}`);
  assert.equal(o.status, "confirmed");
  assert.equal(o.payment_status, "paid");
  assert.equal(Number(o.total), 106.22);
  assert.equal(o.lines.length, 2);
  const pays = q(`SELECT amount, method, provider_ref FROM payments WHERE order_id = ${orderId} AND deleted_at IS NULL`);
  assert.deepEqual(pays.map((p) => [Number(p.amount), p.method, p.provider_ref]), [[106.22, "shopify", `order:${storeId}`]]);
  const [c] = q(`SELECT c.name, c.email FROM customers c JOIN orders o ON o.customer_id = c.id WHERE o.id = ${orderId}`);
  assert.equal(c.email, `${tag}@example.com`);
});

await check("the same notification again, or a second copy of the order, changes nothing", async () => {
  const again = await notify("orders/create", order(), { id: `${tag}-2` });
  assert.equal(again.data.duplicate, true);
  const copy = await notify("orders/create", order());
  assert.equal(copy.data.action, "unchanged");
  assert.equal(q(`SELECT id FROM orders WHERE external_ref = 'shopify:${storeId}'`).length, 1);
  assert.equal(q(`SELECT id FROM payments WHERE order_id = ${orderId}`).length, 1);
});

await check("a store edit updates what the team hasn't changed, and keeps what it has", async () => {
  // the team corrects the recipient's phone in the app
  const edit = await admin("PATCH", "/api/orders", {
    id: orderId, edit: true, customer_name: `Store Buyer ${tag}`, phone: "", email: `${tag}@example.com`, order_type: "retail",
    items_desc: `1× Rose Bouquet (Dozen / Red), 1× Forever Rose`, delivery_date: "2027-03-05", delivery_time: "", address: "1 Square One Dr, Mississauga, ON, L5B 2C9",
    total: 106.22, notes: "", fulfillment_type: "delivery", occasion: "", recipient_name: `Rania ${tag}`, recipient_phone: "647-555-0000",
    card_message: `Thinking of you ${tag}`,
  });
  assert.equal(edit.status, 200, JSON.stringify(edit.data));
  // the store changes the date, the card message and the phone
  const r = await notify("orders/updated", order({
    line_items: [{ title: "Rose Bouquet", variant_title: "Dozen / Red", quantity: 1, price: "55.00",
      properties: [{ name: "Pickup or delivery date", value: "2027-03-06" }, { name: "Card message", value: `Get well soon ${tag}` }] },
    { title: "Forever Rose", variant_title: "Default Title", quantity: 1, price: "29.00", properties: [] }],
    shipping_address: { first_name: "Rania", last_name: tag, address1: "1 Square One Dr", city: "Mississauga", province_code: "ON", zip: "L5B 2C9", phone: "905-555-1111" },
  }));
  assert.equal(r.data.action, "updated");
  const [o] = q(`SELECT delivery_date, card_message, recipient_phone FROM orders WHERE id = ${orderId}`);
  assert.equal(o.delivery_date, "2027-03-06");
  assert.equal(o.card_message, `Get well soon ${tag}`);
  assert.equal(o.recipient_phone, "647-555-0000", "the team's phone fix stays");
  assert.ok(q(`SELECT summary FROM activity WHERE entity = 'order' AND entity_id = ${orderId} AND summary LIKE '%changed in the store%'`).length >= 1);
});

await check("the order page and the cards page show the gift details", async () => {
  const detail = await page(`/orders/${orderId}`);
  assert.match(detail, /For the recipient/);
  assert.match(detail, new RegExp(`Get well soon ${tag}`));
  assert.match(detail, new RegExp(`Online store #E${tag}`));
  const cards = await page(`/orders/cards?ids=${orderId}`);
  assert.match(cards, new RegExp(`Get well soon ${tag}`));
  assert.match(cards, new RegExp(`For Rania ${tag}`));
  assert.match(cards, /Print 1 card/);
});

await check("a refund in the store is recorded once as money going back", async () => {
  const refund = { id: Number(`88${Date.now()}`.slice(0, 14)), created_at: new Date().toISOString(), transactions: [{ kind: "refund", status: "success", amount: "32.77" }] };
  const upd = order({ financial_status: "partially_refunded", current_total_price: "73.45", current_total_tax: "8.45", refunds: [refund] });
  await notify("orders/updated", upd);
  await notify("orders/updated", upd);
  const pays = q(`SELECT amount FROM payments WHERE order_id = ${orderId} AND deleted_at IS NULL ORDER BY id`);
  assert.deepEqual(pays.map((p) => Number(p.amount)), [106.22, -32.77]);
  const [o] = q(`SELECT payment_status, total FROM orders WHERE id = ${orderId}`);
  assert.equal(Number(o.total), 73.45);
  assert.equal(o.payment_status, "paid");
});

await check("a cancellation in the store cancels the order here and frees its stems", async () => {
  const batch = exec(`INSERT INTO inventory_batches (variety, quantity, initial_quantity, unit_cost, intake_date, status, assigned_order_id)
    VALUES ('E2E rose ${tag}', 12, 12, 1.1, CURRENT_DATE, 'reserved', ${orderId}) RETURNING id`).split("\n")[0];
  const r = await notify("orders/cancelled", order({ cancelled_at: new Date().toISOString(), financial_status: "refunded" }));
  assert.equal(r.status, 200);
  const [o] = q(`SELECT status FROM orders WHERE id = ${orderId}`);
  assert.equal(o.status, "cancelled");
  const [b] = q(`SELECT status, assigned_order_id FROM inventory_batches WHERE id = ${batch}`);
  assert.deepEqual([b.status, b.assigned_order_id], ["available", null]);
  exec(`DELETE FROM inventory_batches WHERE id = ${batch}`);
});

await check("a Valentine's piece takes its day and window from the size, and an unpaid order waits as pending", async () => {
  const id2 = storeId + 1;
  const r = await notify("orders/create", order({
    id: id2, name: `#V${tag}`, financial_status: "pending",
    line_items: [{ title: "Valentine's Roses", variant_title: "Two Dozen / Sun 14 Feb, morning", quantity: 1, price: "149.00", properties: [] }],
  }));
  const [o] = q(`SELECT delivery_date, notes, status, payment_status, needs_check FROM orders WHERE id = ${r.data.orderId}`);
  assert.match(o.delivery_date, /^20\d\d-02-14$/);
  assert.match(o.notes, /Delivery window: morning/);
  assert.equal(o.status, "pending");
  assert.equal(o.payment_status, "unpaid");
  assert.equal(o.needs_check, "");
  // paid later in the store: confirmed, with the payment
  await notify("orders/paid", order({ id: id2, name: `#V${tag}`, financial_status: "paid", total_price: "168.37", current_total_price: "168.37",
    line_items: [{ title: "Valentine's Roses", variant_title: "Two Dozen / Sun 14 Feb, morning", quantity: 1, price: "149.00", properties: [] }] }));
  const [o2] = q(`SELECT status, payment_status FROM orders WHERE id = ${r.data.orderId}`);
  assert.equal(o2.status, "confirmed");
  assert.equal(o2.payment_status, "paid");
});

await check("an order with no date is flagged, shows in the bell, and can be marked checked", async () => {
  const r = await notify("orders/create", order({ id: storeId + 2, name: `#N${tag}`, line_items: [{ title: "The Candle", quantity: 1, price: "24.00", properties: [] }] }));
  const id = r.data.orderId;
  assert.match(q(`SELECT needs_check FROM orders WHERE id = ${id}`)[0].needs_check, /No date/);
  const bell = await admin("GET", "/api/notifications");
  assert.ok(bell.data.items.some((i) => i.href === `/orders/${id}` && /Check store order/.test(i.title)), "in the bell");
  await admin("PATCH", "/api/orders", { id, clearCheck: true });
  assert.equal(q(`SELECT needs_check FROM orders WHERE id = ${id}`)[0].needs_check, "");
});

await check("an in-person sale is saved as picked up, so it never shows as work to do", async () => {
  const r = await notify("orders/create", order({ id: storeId + 3, name: `#P${tag}`, source_name: "pos", shipping_address: null, shipping_lines: [],
    line_items: [{ title: "Gajra Pair", quantity: 2, price: "15.00", properties: [] }], total_price: "33.90", current_total_price: "33.90", total_tax: "3.90", current_total_tax: "3.90" }));
  const [o] = q(`SELECT status, fulfillment_type, payment_status FROM orders WHERE id = ${r.data.orderId}`);
  assert.deepEqual([o.status, o.fulfillment_type, o.payment_status], ["picked_up", "pickup", "paid"]);
});

await check("Settings → Online store saves date rules and adds a sample order marked as a test", async () => {
  const s = await admin("POST", "/api/settings", { shopify: { dateRules: { "Wedding date": "friday_before" } } });
  assert.equal(s.status, 200);
  assert.equal(s.data.shopify.dateRules["wedding date"], "friday_before");
  await admin("POST", "/api/settings", { shopify: { dateRules: { "Wedding date": "thursday_before" } } });
  const r = await admin("POST", "/api/settings", { shopifySample: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const [o] = q(`SELECT source, card_message, notes, ext_data FROM orders WHERE id = ${r.data.orderId}`);
  assert.equal(o.source, "shopify");
  assert.ok(o.card_message.length > 0);
  assert.match(o.notes, /Test order/);
  assert.equal(o.ext_data.test, true);
  const pay = q(`SELECT livemode FROM payments WHERE order_id = ${r.data.orderId}`)[0];
  assert.equal(pay.livemode, false);
  // clean up
  await admin("DELETE", "/api/orders", { id: r.data.orderId });
});

await check("switched off, store notifications are acknowledged but bring nothing in", async () => {
  await admin("POST", "/api/settings", { shopify: { enabled: false } });
  const r = await notify("orders/create", order({ id: storeId + 4, name: `#OFF${tag}` }));
  assert.equal(r.status, 200);
  assert.equal(r.data.action, "ignored");
  assert.equal(q(`SELECT id FROM orders WHERE external_ref = 'shopify:${storeId + 4}'`).length, 0);
  await admin("POST", "/api/settings", { shopify: { enabled: settingsBefore?.shopify?.enabled ?? true } });
});

console.log(`\n${passed} Shopify checks passed`);
