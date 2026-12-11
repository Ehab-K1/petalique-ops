/*
 * End-to-end checks for signing quotes and paying by card from a link, against a
 * running app, the local database and the Stripe stand-in (scripts/stripe-mock.mjs).
 *
 *   node scripts/stripe-mock.mjs &
 *   STRIPE_SECRET_KEY=sk_test_mock STRIPE_WEBHOOK_SECRET=whsec_... STRIPE_API_BASE=http://localhost:4545 npx next dev
 *   STRIPE_WEBHOOK_SECRET=whsec_... ADMIN_EMAIL=... ADMIN_PASSWORD=... ADMIN_TOTP=... node scripts/e2e-payments.mjs
 *
 * Reads the local database with psql to confirm what was recorded. Creates its own
 * uniquely named quotes and puts Settings → Payments back the way it found them.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { BASE, refuseProduction, owner } from "./e2e-helpers.mjs";
import { signPayload } from "../lib/payments/stripe.js";

refuseProduction();
const MOCK = process.env.STRIPE_MOCK || "http://localhost:4545";
const WHSEC = process.env.STRIPE_WEBHOOK_SECRET || "whsec_local_e2e_secret_0123456789abcdef";
const tag = Date.now().toString(36);
let passed = 0;
async function check(name, fn) {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
}

/* one row or many, straight from the local database */
function q(sqlText) {
  const out = execFileSync("psql", ["-h", process.env.PGHOST || "/tmp", "-U", "postgres", "-d", process.env.PGDB || "pf", "-tA", "-c",
    `SELECT COALESCE(json_agg(t), '[]'::json) FROM (${sqlText}) t`], { encoding: "utf8" });
  return JSON.parse(out.trim() || "[]");
}
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;

const ip = () => `198.51.100.${1 + Math.floor(Math.random() * 250)}`;
const pub = async (path, body, headers = {}) => {
  const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip(), ...headers }, body: JSON.stringify(body || {}) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
/* the page's HTML with React's text separators removed, so sentences read as written */
const page = async (path) => (await (await fetch(`${BASE}${path}`)).text()).replace(/<!-- -->/g, "");
/* match without dumping the whole page into the error */
const short = (html) => (html.match(/<div class="doc">[\s\S]*?<\/div><\/div><!--/) || [html.slice(0, 400)])[0].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(-700);
const has = (html, re) => assert.ok(re.test(html), `expected ${re} in: …${short(html)}`);
const hasNot = (html, re) => assert.ok(!re.test(html), `did not expect ${re} in: …${short(html)}`);
const fp = (html) => (html.match(/fingerprint\\?":\\?"([a-f0-9]{64})/) || [])[1];
const mock = async (path, method = "GET") => (await fetch(`${MOCK}${path}`, { method })).json();
let evtN = 0;
async function webhook(type, object, { livemode = false, id, secret = WHSEC } = {}) {
  const ev = { id: id || `evt_${tag}_${++evtN}`, object: "event", type, livemode, data: { object } };
  const raw = JSON.stringify(ev);
  const r = await fetch(`${BASE}/api/webhooks/stripe`, { method: "POST", headers: { "content-type": "application/json", "stripe-signature": signPayload(raw, secret) }, body: raw });
  return { status: r.status, data: await r.json().catch(() => ({})), id: ev.id };
}

const admin = await owner();
const before = (await admin("GET", "/api/settings")).data.payments;
assert.ok(before, "the owner can read the payment settings");
const setPayments = async (p) => {
  const r = await admin("POST", "/api/settings", { payments: p });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.payments;
};
await setPayments({ signing: true, cards: true, terms: `Your deposit holds the date (${tag}).\nChanges up to 14 days before the event.` });

async function newQuote(name, over = {}) {
  const r = await admin("POST", "/api/invoices", {
    kind: "quote", customer_name: name, customer_email: `${tag}-${name.split(" ")[0].toLowerCase()}@example.com`,
    items: [
      { section: "Mehndi", name: "Marigold garlands", qty: 10, price: 45 },
      { section: "Wedding day", name: "Mandap florals", detail: "Roses and orchids", qty: 1, price: 1800 },
    ],
    tax_rate: 13, deposit_pct: 30, event_date: "Aug 7 & Aug 8, 2027", due_date: "2099-12-31", notes: "Deposit holds the date", ...over,
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const s = await admin("PATCH", "/api/invoices", { id: r.data.id, status: "sent" });
  assert.equal(s.status, 200);
  return r.data; // { id, number, token }
}
const DEPOSIT = 762.75; // (450 + 1800) × 1.13 × 30%
const TOTAL = 2542.5;

let A, sessionA;
await check("a sent quote shows the booking terms and a sign-and-pay box", async () => {
  A = await newQuote(`Maya ${tag}`);
  const html = await page(`/i/${A.token}`);
  has(html, /Accept this quote/);
  has(html, /Sign and pay the \$762\.75 deposit/);
  assert.match(html, new RegExp(`Your deposit holds the date \\(${tag}\\)`));
  assert.ok(fp(html), "the page carries the quote's fingerprint");
});

await check("signing needs a name, the tick box and the version on screen", async () => {
  const f = fp(await page(`/i/${A.token}`));
  assert.equal((await pub(`/api/public/quotes/${A.token}/sign`, { name: "M", agree: true, fingerprint: f })).status, 400);
  assert.equal((await pub(`/api/public/quotes/${A.token}/sign`, { name: "Maya Patel", agree: false, fingerprint: f })).status, 400);
  const stale = await pub(`/api/public/quotes/${A.token}/sign`, { name: "Maya Patel", agree: true, fingerprint: "0".repeat(64) });
  assert.equal(stale.status, 409);
  assert.equal(stale.data.stale, true);
  assert.equal((await pub(`/api/public/quotes/${"f".repeat(32)}/sign`, { name: "Maya Patel", agree: true, fingerprint: f })).status, 404);
});

await check("another website can't sign or pay on a client's behalf", async () => {
  const f = fp(await page(`/i/${A.token}`));
  const r = await pub(`/api/public/quotes/${A.token}/sign`, { name: "Maya Patel", agree: true, fingerprint: f },
    { origin: "https://evil.example", "sec-fetch-site": "cross-site" });
  assert.equal(r.status, 403);
  assert.equal((await pub(`/api/public/pay/${A.token}`, {}, { origin: "https://evil.example", "sec-fetch-site": "cross-site" })).status, 403);
});

await check("signing records the signature and opens a card checkout for the deposit, in CAD", async () => {
  const f = fp(await page(`/i/${A.token}`));
  const r = await pub(`/api/public/quotes/${A.token}/sign`, { name: "Maya Patel", agree: true, fingerprint: f });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.url, /^http:\/\/localhost:4545\/pay\/cs_test_/);
  sessionA = r.data.url.split("/pay/")[1];
  const s = (await mock("/_sessions")).find((x) => x.id === sessionA);
  assert.equal(s.amount_total, 76275);
  assert.equal(s.currency, "cad");
  assert.equal(s.metadata.invoice_id, String(A.id));
  assert.equal(s._params.payment_method_types[0], "card");
  assert.equal(s.customer_email, `${tag}-maya@example.com`);
  assert.ok(s.success_url.endsWith(`/i/${A.token}?paid={CHECKOUT_SESSION_ID}`));
  const [sig] = q(`SELECT signer_name, content_hash, terms_text, deposit, signer_ip FROM quote_signatures WHERE invoice_id = ${A.id}`);
  assert.equal(sig.signer_name, "Maya Patel");
  assert.equal(sig.content_hash, f);
  assert.equal(Number(sig.deposit), DEPOSIT);
  assert.match(sig.terms_text, new RegExp(tag));
  assert.ok(sig.signer_ip, "the network address is kept as evidence");
  assert.equal(q(`SELECT status FROM invoices WHERE id = ${A.id}`)[0].status, "signed");
});

await check("a signed quote asks for the deposit and reuses the same checkout", async () => {
  const html = await page(`/i/${A.token}`);
  has(html, /Pay the deposit to hold your date/);
  has(html, /Signed online by Maya Patel/);
  has(html, /SIGNED · DEPOSIT DUE/);
  const r = await pub(`/api/public/pay/${A.token}`);
  assert.equal(r.status, 200);
  assert.ok(r.data.url.endsWith(sessionA), "the open checkout is reused, so two taps can't make two payments");
  const again = await pub(`/api/public/quotes/${A.token}/sign`, { name: "Maya Patel", agree: true, fingerprint: fp(html) || "x" });
  assert.equal(again.status, 409);
});

await check("Stripe notifications with a bad signature or the wrong mode change nothing", async () => {
  const forged = await webhook("checkout.session.completed", { id: sessionA, payment_status: "paid" }, { secret: "whsec_wrong" });
  assert.equal(forged.status, 400);
  const live = await webhook("checkout.session.completed", { id: sessionA, payment_status: "paid", livemode: true }, { livemode: true });
  assert.equal(live.status, 200);
  assert.equal(live.data.ignored, "other mode");
  assert.equal(q(`SELECT COUNT(*)::int AS n FROM payments WHERE invoice_id = ${A.id}`)[0].n, 0);
});

let orderA, intentA;
await check("a paid deposit is recorded once, the quote is accepted and the order is booked", async () => {
  const paid = await mock(`/_pay/${sessionA}`, "POST");
  intentA = paid.payment_intent;
  const r = await webhook("checkout.session.completed", paid);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.result.recorded, true);
  const dup = await webhook("checkout.session.completed", paid, { id: r.id });
  assert.equal(dup.data.duplicate, true);
  const retry = await webhook("checkout.session.completed", paid); // a new event id for the same payment
  assert.equal(retry.data.result.duplicate, true);
  const pays = q(`SELECT amount, method, provider, provider_ref, livemode, order_id, reference FROM payments WHERE invoice_id = ${A.id}`);
  assert.equal(pays.length, 1);
  assert.equal(Number(pays[0].amount), DEPOSIT);
  assert.equal(pays[0].method, "card");
  assert.equal(pays[0].provider_ref, intentA);
  assert.equal(pays[0].livemode, false);
  assert.match(pays[0].reference, /\(test\)/);
  const [inv] = q(`SELECT status, order_id FROM invoices WHERE id = ${A.id}`);
  assert.equal(inv.status, "accepted");
  assert.ok(inv.order_id);
  orderA = inv.order_id;
  assert.equal(pays[0].order_id, orderA);
  const [o] = q(`SELECT status, payment_status, delivery_date::text AS d, total FROM orders WHERE id = ${orderA}`);
  assert.equal(o.status, "confirmed");
  assert.equal(o.payment_status, "deposit");
  assert.equal(o.d, "2027-08-07", "the order lands on the first event date");
  assert.equal(Number(o.total), TOTAL);
  const html = await page(`/i/${A.token}`);
  has(html, /Booked/);
  has(html, /\$762\.75 paid so far/);
  has(html, /Pay the \$1,779\.75 balance/);
  // what's left can be paid on the same link
  const bal = await pub(`/api/public/pay/${A.token}`);
  assert.equal(bal.status, 200, JSON.stringify(bal.data));
  const bs = (await mock("/_sessions")).find((x) => bal.data.url.endsWith(x.id));
  assert.equal(bs.amount_total, 177975);
  assert.equal(bs.metadata.purpose, "balance");
});

await check("refunds made in Stripe are recorded as they happen, once each", async () => {
  const charge = (cents) => ({ id: `ch_${tag}`, object: "charge", payment_intent: intentA, amount: 76275, amount_refunded: cents, livemode: false });
  assert.equal((await webhook("charge.refunded", charge(10000))).data.result.recorded, true);
  assert.equal((await webhook("charge.refunded", charge(10000))).data.result.duplicate, true);
  assert.equal((await webhook("charge.refunded", charge(76275))).data.result.amount, 662.75);
  const rows = q(`SELECT amount FROM payments WHERE invoice_id = ${A.id} ORDER BY id`).map((x) => Number(x.amount));
  assert.deepEqual(rows, [DEPOSIT, -100, -662.75]);
  assert.equal(q(`SELECT payment_status FROM orders WHERE id = ${orderA}`)[0].payment_status, "unpaid");
});

let B, sessionB;
await check("back from the card page before Stripe's notice: the link asks Stripe and books it", async () => {
  B = await newQuote(`Arjun ${tag}`);
  const r = await pub(`/api/public/quotes/${B.token}/sign`, { name: "Arjun Mehta", agree: true, fingerprint: fp(await page(`/i/${B.token}`)) });
  sessionB = r.data.url.split("/pay/")[1];
  const cancelled = await page(`/i/${B.token}?cancelled=1`);
  has(cancelled, /Payment cancelled\. Nothing was charged\./);
  const paid = await mock(`/_pay/${sessionB}`, "POST");
  const html = await page(`/i/${B.token}?paid=${sessionB}`);
  has(html, /Booked/);
  has(html, /Thank you\. /);
  assert.equal(q(`SELECT status FROM invoices WHERE id = ${B.id}`)[0].status, "accepted");
  const late = await webhook("checkout.session.completed", paid);
  assert.equal(late.data.result.duplicate, true, "the notification arriving afterwards changes nothing");
  assert.equal(q(`SELECT COUNT(*)::int AS n FROM payments WHERE invoice_id = ${B.id}`)[0].n, 1);
  // a made-up session id on the address does nothing
  assert.doesNotMatch(await page(`/i/${B.token}?paid=cs_test_${"a".repeat(24)}`), /Payment received/);
});

let INV;
await check("the deposit follows the quote onto its invoice, which offers the balance by card", async () => {
  const conv = await admin("PATCH", "/api/invoices", { id: B.id, convert: true });
  assert.equal(conv.status, 200, JSON.stringify(conv.data));
  INV = q(`SELECT id, token, status FROM invoices WHERE id = ${conv.data.id}`)[0];
  await admin("PATCH", "/api/invoices", { id: INV.id, status: "sent" });
  // with an invoice for the booking, the quote's link points there instead of taking the balance itself
  const onQuote = await pub(`/api/public/pay/${B.token}`);
  assert.equal(onQuote.status, 409, JSON.stringify(onQuote.data));
  hasNot(await page(`/i/${B.token}`), /Pay the \$1,779\.75 balance/);
  assert.equal(Number(q(`SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE invoice_id = ${INV.id}`)[0].s), DEPOSIT);
  const html = await page(`/i/${INV.token}`);
  has(html, /Pay the \$1,779\.75 balance/);
  const r = await pub(`/api/public/pay/${INV.token}`);
  assert.equal(r.status, 200);
  const sid = r.data.url.split("/pay/")[1];
  assert.equal((await mock("/_sessions")).find((x) => x.id === sid).amount_total, 177975);
  const paid = await mock(`/_pay/${sid}`, "POST");
  assert.equal((await webhook("checkout.session.completed", paid)).data.result.recorded, true);
  assert.equal(q(`SELECT status FROM invoices WHERE id = ${INV.id}`)[0].status, "paid");
  const [o] = q(`SELECT payment_status FROM orders WHERE id = (SELECT order_id FROM invoices WHERE id = ${INV.id})`);
  assert.equal(o.payment_status, "paid");
  assert.equal((await pub(`/api/public/pay/${INV.token}`)).status, 409);
});

await check("a quote from a sales deal books through the deal: deal won, one order", async () => {
  const lead = await admin("POST", "/api/crm/contacts", { name: `Deal Bride ${tag}`, email: `deal-${tag}@example.com`, occasion: "Wedding", budget: 2500, required_date: "2027-06-12" });
  assert.equal(lead.status, 200, JSON.stringify(lead.data));
  const oppId = lead.data.opportunity_id;
  const D = await newQuote(`Deal Bride ${tag}`, { opportunity_id: oppId });
  const r = await pub(`/api/public/quotes/${D.token}/sign`, { name: "Deal Bride", agree: true, fingerprint: fp(await page(`/i/${D.token}`)) });
  const sid = r.data.url.split("/pay/")[1];
  const paid = await mock(`/_pay/${sid}`, "POST");
  assert.equal((await webhook("checkout.session.completed", paid)).data.result.recorded, true);
  const [opp] = q(`SELECT stage, order_id FROM opportunities WHERE id = ${oppId}`);
  assert.equal(opp.stage, "closed_won");
  const [inv] = q(`SELECT status, order_id FROM invoices WHERE id = ${D.id}`);
  assert.equal(inv.status, "accepted");
  assert.equal(inv.order_id, opp.order_id, "the quote, the deal and the payment share one order");
  assert.equal(q(`SELECT COUNT(*)::int AS n FROM orders WHERE opportunity_id = ${oppId}`)[0].n, 1);
  assert.equal(q(`SELECT order_id FROM payments WHERE invoice_id = ${D.id}`)[0].order_id, opp.order_id);
  assert.equal(q(`SELECT payment_status FROM orders WHERE id = ${opp.order_id}`)[0].payment_status, "deposit");
});

await check("a quote with no deposit is booked as soon as it's signed", async () => {
  const C = await newQuote(`Lena ${tag}`, { deposit_pct: 0 });
  has(await page(`/i/${C.token}`), /Sign and book/);
  const r = await pub(`/api/public/quotes/${C.token}/sign`, { name: "Lena Ruiz", agree: true, fingerprint: fp(await page(`/i/${C.token}`)) });
  assert.equal(r.data.booked, true);
  const [inv] = q(`SELECT status, order_id FROM invoices WHERE id = ${C.id}`);
  assert.equal(inv.status, "accepted");
  assert.ok(inv.order_id);
});

await check("changing a signed quote asks the client to sign the new version", async () => {
  const D = await newQuote(`Omar ${tag}`);
  const signed = await pub(`/api/public/quotes/${D.token}/sign`, { name: "Omar Haddad", agree: true, fingerprint: fp(await page(`/i/${D.token}`)) });
  const oldSession = signed.data.url.split("/pay/")[1];
  const [row] = q(`SELECT * FROM invoices WHERE id = ${D.id}`);
  const edit = await admin("PATCH", "/api/invoices", {
    id: D.id, edit: true, customer_name: row.customer_name, customer_email: row.customer_email, items: row.items,
    tax_rate: 13, discount: 0, issue_date: "2026-12-09", due_date: "2099-12-31", event_date: row.event_date, deposit_pct: 50, notes: row.notes,
  });
  assert.equal(edit.status, 200);
  assert.equal(q(`SELECT status FROM invoices WHERE id = ${D.id}`)[0].status, "sent");
  assert.equal((await mock("/_sessions")).find((x) => x.id === oldSession).status, "expired", "the old card page is closed at Stripe");
  const html = await page(`/i/${D.token}`);
  has(html, /Sign the updated quote/);
  has(html, /Sign and pay the \$1,271\.25 deposit/);
  // fixing only the phone number keeps the signature
  const E = await newQuote(`Priya ${tag}`);
  await pub(`/api/public/quotes/${E.token}/sign`, { name: "Priya Shah", agree: true, fingerprint: fp(await page(`/i/${E.token}`)) });
  const [e] = q(`SELECT * FROM invoices WHERE id = ${E.id}`);
  await admin("PATCH", "/api/invoices", {
    id: E.id, edit: true, customer_name: e.customer_name, customer_email: e.customer_email, customer_phone: "905-555-0142", items: e.items,
    tax_rate: 13, discount: 0, issue_date: "2026-12-09", due_date: "2099-12-31", event_date: e.event_date, deposit_pct: 30, notes: e.notes,
  });
  assert.equal(q(`SELECT status FROM invoices WHERE id = ${E.id}`)[0].status, "signed");
});

await check("a deposit paid on the old version is recorded but doesn't book the changed quote", async () => {
  const R = await newQuote(`Rhea ${tag}`);
  const signed = await pub(`/api/public/quotes/${R.token}/sign`, { name: "Rhea Kapoor", agree: true, fingerprint: fp(await page(`/i/${R.token}`)) });
  const sid = signed.data.url.split("/pay/")[1];
  const paid = await mock(`/_pay/${sid}`, "POST"); // paid at Stripe; the notification is still on its way
  const [row] = q(`SELECT * FROM invoices WHERE id = ${R.id}`);
  await admin("PATCH", "/api/invoices", {
    id: R.id, edit: true, customer_name: row.customer_name, customer_email: row.customer_email, items: row.items,
    tax_rate: 13, discount: 0, issue_date: "2026-12-09", due_date: "2099-12-31", event_date: row.event_date, deposit_pct: 50, notes: row.notes,
  });
  assert.equal((await webhook("checkout.session.completed", paid)).data.result.recorded, true);
  assert.equal(Number(q(`SELECT SUM(amount) AS s FROM payments WHERE invoice_id = ${R.id}`)[0].s), DEPOSIT);
  const [after] = q(`SELECT status, order_id FROM invoices WHERE id = ${R.id}`);
  assert.equal(after.status, "sent");
  assert.equal(after.order_id, null);
  assert.ok(q(`SELECT 1 FROM activity WHERE entity = 'invoice' AND entity_id = ${R.id} AND summary LIKE '%version before your last change%'`).length === 1);
  // signing the new version asks only for what's left of the bigger deposit, then books it
  const html = await page(`/i/${R.token}`);
  has(html, /\$762\.75 of the \$1,271\.25 deposit is already paid/);
  has(html, /Sign and pay the \$508\.50 left/);
  const again = await pub(`/api/public/quotes/${R.token}/sign`, { name: "Rhea Kapoor", agree: true, fingerprint: fp(html) });
  const sid2 = again.data.url.split("/pay/")[1];
  assert.equal((await mock("/_sessions")).find((x) => x.id === sid2).amount_total, 50850);
  assert.equal((await webhook("checkout.session.completed", await mock(`/_pay/${sid2}`, "POST"))).data.result.recorded, true);
  assert.equal(q(`SELECT status FROM invoices WHERE id = ${R.id}`)[0].status, "accepted");
});

await check("ask for changes reaches the bell, and editing the quote clears it", async () => {
  const F = await newQuote(`Sana ${tag}`);
  assert.equal((await pub(`/api/public/quotes/${F.token}/changes`, { message: "x" })).status, 400);
  const r = await pub(`/api/public/quotes/${F.token}/changes`, { message: "Could we swap the peonies for garden roses?" });
  assert.equal(r.status, 200);
  const bell = await admin("GET", "/api/notifications");
  assert.ok(bell.data.items.some((i) => i.title === `Changes asked for — ${F.number}`));
  const [row] = q(`SELECT * FROM invoices WHERE id = ${F.id}`);
  await admin("PATCH", "/api/invoices", {
    id: F.id, edit: true, customer_name: row.customer_name, customer_email: row.customer_email, items: row.items,
    tax_rate: 13, discount: 0, issue_date: "2026-12-09", due_date: "2099-12-31", event_date: row.event_date, deposit_pct: 30, notes: row.notes,
  });
  assert.equal(q(`SELECT change_request FROM invoices WHERE id = ${F.id}`)[0].change_request, "");
});

await check("an expired quote can't be signed", async () => {
  const G = await newQuote(`Ken ${tag}`, { due_date: "2026-01-02" });
  const html = await page(`/i/${G.token}`);
  has(html, /This quote has expired/);
  assert.equal((await pub(`/api/public/quotes/${G.token}/sign`, { name: "Ken Ito", agree: true, fingerprint: "0".repeat(64) })).status, 409);
});

await check("with cards off, a signed quote waits for the studio to collect the deposit", async () => {
  await setPayments({ cards: false });
  const H = await newQuote(`Zoe ${tag}`);
  has(await page(`/i/${H.token}`), /Sign the quote/);
  const r = await pub(`/api/public/quotes/${H.token}/sign`, { name: "Zoe Clark", agree: true, fingerprint: fp(await page(`/i/${H.token}`)) });
  assert.equal(r.status, 200);
  assert.equal(r.data.url, undefined);
  has(await page(`/i/${H.token}`), /will be in touch about the \$762\.75 deposit/);
  assert.equal((await pub(`/api/public/pay/${H.token}`)).status, 409);
  const bell = await admin("GET", "/api/notifications");
  assert.ok(bell.data.items.some((i) => i.title === `Signed, deposit not paid — ${H.number}`));
  await setPayments({ signing: false });
  const I = await newQuote(`Ana ${tag}`);
  hasNot(await page(`/i/${I.token}`), /Accept this quote/);
  assert.equal((await pub(`/api/public/quotes/${I.token}/sign`, { name: "Ana Silva", agree: true, fingerprint: "0".repeat(64) })).status, 409);
});

await check("the customer's information download includes their signatures, and erasing removes the name and address", async () => {
  const [{ customer_id: cid }] = q(`SELECT customer_id FROM invoices WHERE id = ${A.id}`);
  const zip = await admin("GET", `/api/privacy/customers/${cid}`, null, true);
  assert.equal(zip.status, 200);
  assert.ok(zip.buf.includes(Buffer.from("signatures.csv")));
  const [c] = q(`SELECT name FROM customers WHERE id = ${cid}`);
  const er = await admin("POST", `/api/privacy/customers/${cid}`, { action: "erase", confirm: c.name });
  assert.equal(er.status, 200, JSON.stringify(er.data));
  const [sig] = q(`SELECT signer_name, signer_ip, content_hash, erased_at FROM quote_signatures WHERE invoice_id = ${A.id}`);
  assert.match(sig.signer_name, /^Erased customer/);
  assert.equal(sig.signer_ip, "");
  assert.ok(sig.erased_at && sig.content_hash);
  const leftovers = q(`SELECT summary FROM activity WHERE entity = 'invoice' AND entity_id = ${A.id} AND summary LIKE ${lit("%Maya Patel%")}`);
  assert.equal(leftovers.length, 0, "the typed name is gone from the activity log too");
  hasNot(await page(`/i/${A.token}`), /Maya Patel/);
});

await check("the system health page reports the card payment connection", async () => {
  const sys = await admin("GET", "/settings?tab=system", null, true);
  assert.equal(sys.status, 200);
  assert.match(sys.buf.toString(), /Card payments/);
});

await setPayments({ signing: before.signing, cards: before.cards, terms: before.terms });
console.log(`\n${passed} payment checks passed`);
