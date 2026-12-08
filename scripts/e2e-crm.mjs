/*
 * End-to-end checks for the Sales CRM against a running server + database
 * (local: see scripts/neon-local.mjs). Exercises the flows where a bug would
 * cost money or trust: duplicates, double-clicks, conversions, permissions.
 *
 *   BASE=http://localhost:3000 ADMIN_EMAIL=... ADMIN_PASSWORD=... node scripts/e2e-crm.mjs
 *
 * Creates its own uniquely-named test records. Never point it at production.
 */
import assert from "node:assert/strict";

const BASE = process.env.BASE || "http://localhost:3000";
if (/vercel\.app|petalique/i.test(BASE) && !process.env.I_KNOW_THIS_IS_NOT_PROD) {
  console.error("Refusing to run against what looks like production. Set BASE to a local or staging server.");
  process.exit(1);
}
const tag = Date.now().toString(36);
// unique 7-digit phone numbers per run, so duplicate detection doesn't (correctly) flag a re-run
const phone = () => `905-${String(200 + Math.floor(Math.random() * 700))}-${String(Math.floor(Math.random() * 10000)).padStart(4, "0")}`;
let passed = 0;

async function session(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
  assert.equal(res.status, 200, `login ${email}`);
  const cookie = res.headers.get("set-cookie").split(";")[0];
  return async (method, path, body) => {
    const r = await fetch(`${BASE}${path}`, { method, headers: { "content-type": "application/json", cookie }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data };
  };
}
async function check(name, fn) {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
}

const admin = await session(process.env.ADMIN_EMAIL || "owner@petalique.com", process.env.ADMIN_PASSWORD || "PetaliqueAdmin1!");

let acct, b2c, opp;
await check("B2B prospect is created with a deal and a first task", async () => {
  const r = await admin("POST", "/api/crm/accounts", { name: `E2E Hotel ${tag}`, industry: "Hotel", est_monthly_budget: 900, contact: { name: `Dana ${tag}`, email: `dana-${tag}@example.com`, phone: phone() } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  acct = r.data;
  assert.ok(acct.opportunity_id);
});

await check("duplicate company is flagged, not silently created", async () => {
  const r = await admin("POST", "/api/crm/accounts", { name: `E2E Hotel ${tag}` });
  assert.equal(r.status, 409);
  assert.ok(r.data.duplicates.some((d) => d.type === "account"));
});

await check("closing as lost requires a reason", async () => {
  const r = await admin("PATCH", "/api/crm/opportunities", { id: acct.opportunity_id, stage: "closed_lost" });
  assert.equal(r.status, 400);
});

await check("B2C lead + deal", async () => {
  const r = await admin("POST", "/api/crm/contacts", { name: `E2E Bride ${tag}`, email: `bride-${tag}@example.com`, occasion: "Wedding", budget: 2400, required_date: "2027-06-12" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  b2c = r.data;
  opp = b2c.opportunity_id;
});

await check("conversion is idempotent: same key twice and a fresh key → one order", async () => {
  const a = await admin("PATCH", "/api/crm/opportunities", { id: opp, convert: true, create_invoice: true, idempotency_key: `k-${tag}` });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  const b = await admin("PATCH", "/api/crm/opportunities", { id: opp, convert: true, create_invoice: true, idempotency_key: `k-${tag}` });
  const c = await admin("PATCH", "/api/crm/opportunities", { id: opp, convert: true, create_invoice: true, idempotency_key: `k2-${tag}` });
  assert.equal(b.data.orderId, a.data.orderId);
  assert.equal(c.data.orderId, a.data.orderId);
  assert.equal(c.data.invoiceId, a.data.invoiceId);
  assert.equal(c.data.created, false);
});

await check("public form: the same submission twice creates one order and one B2C deal", async () => {
  const body = { customer_name: `E2E Walk ${tag}`, phone: phone(), delivery_date: "2027-02-13", products: ["Bouquet"], quantity: "1", preferred_contact: "WhatsApp", fulfillment_type: "pickup", occasion: "Valentine's Day", submission_key: `sub-${tag}` };
  const send = () => fetch(`${BASE}/api/public/orders`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
  const [x, y] = await Promise.all([send(), send()]);
  assert.ok(x.ok && y.ok);
  assert.equal(x.id, y.id);
});

let po;
await check("PO approval: review required, then exactly one order + invoice", async () => {
  const c = await admin("POST", "/api/crm/purchase-orders", { account_id: acct.id, po_number: `E2E-${tag}`, fulfilment_date: "2027-01-11", items: [{ product: "Lobby arrangement", qty: 2, unit_price: 150 }], est_direct_costs: 120 });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  po = c.data.id;
  const noReview = await admin("PATCH", "/api/crm/purchase-orders", { id: po, approve: true, review: {} });
  assert.equal(noReview.status, 400);
  const review = { qty: true, capacity: true, inventory: true, pricing: true };
  const [a, b] = await Promise.all([
    admin("PATCH", "/api/crm/purchase-orders", { id: po, approve: true, review, create_invoice: true, idempotency_key: `po-${tag}` }),
    admin("PATCH", "/api/crm/purchase-orders", { id: po, approve: true, review, create_invoice: true, idempotency_key: `po2-${tag}` }),
  ]);
  const ok = [a, b].filter((r) => r.status === 200);
  assert.ok(ok.length >= 1, JSON.stringify([a.data, b.data]));
  const again = await admin("PATCH", "/api/crm/purchase-orders", { id: po, approve: true, review, create_invoice: true, idempotency_key: `po3-${tag}` });
  assert.equal(again.status, 200);
  for (const r of ok) assert.equal(r.data.orderId, again.data.orderId);
  assert.ok(again.data.invoiceId);
});

await check("cadence can't be started twice on one deal", async () => {
  const r = await admin("POST", "/api/crm/opportunities", { pipeline: "b2b", account_id: acct.id, title: `Second deal ${tag}` });
  assert.equal(r.status, 200);
  const s1 = await admin("PATCH", "/api/crm/opportunities", { id: r.data.id, cadence: "start", template_id: 1 });
  const s2 = await admin("PATCH", "/api/crm/opportunities", { id: r.data.id, cadence: "start", template_id: 1 });
  assert.equal(s1.status, 200, JSON.stringify(s1.data));
  assert.equal(s2.status, 409);
});

await check("staff permissions are enforced on the server", async () => {
  const email = `staff-${tag}@example.com`;
  const mk = await admin("POST", "/api/users", { name: `Staff ${tag}`, email, password: "StaffPass123!", role: "staff" });
  assert.equal(mk.status, 200, JSON.stringify(mk.data));
  const staff = await session(email, "StaffPass123!");
  // the admin's deal is not theirs
  const edit = await staff("PATCH", "/api/crm/opportunities", { id: acct.opportunity_id, edit: true, title: "hijack" });
  assert.equal(edit.status, 403);
  const settings = await staff("PATCH", "/api/crm/settings", { margin_warning_pct: 5 });
  assert.equal(settings.status, 403);
  const target = await staff("POST", "/api/crm/goals", { metric: "revenue", period: "monthly", target: 1 });
  assert.equal(target.status, 403);
  const exp = await staff("GET", "/api/crm/export?report=by_customer");
  assert.equal(exp.status, 403);
  const price = await staff("POST", "/api/crm/pricing", { agreement: true, account_id: acct.id, product: "x", unit_price: 1 });
  assert.equal(price.status, 403);
  // their own lead works
  const mine = await staff("POST", "/api/crm/contacts", { name: `Staff lead ${tag}`, phone: phone() });
  assert.equal(mine.status, 200, JSON.stringify(mine.data));
});

await check("live sync counter moves after a write", async () => {
  const a = await admin("GET", "/api/sync");
  await admin("POST", "/api/crm/tasks", { title: `ping ${tag}`, due_date: "2027-01-01" });
  const b = await admin("GET", "/api/sync");
  assert.ok(b.data.v > a.data.v);
});

console.log(`\n${passed} end-to-end checks passed`);
