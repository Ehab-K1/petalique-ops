/*
 * End-to-end checks for emails to clients, against a running app, the local
 * database, the Stripe stand-in and the email stand-in (scripts/email-mock.mjs):
 * the Email button, booked and receipt emails from the link, balance reminders,
 * the order form's auto-reply, delivery notes with the door photo, review requests
 * and unsubscribing, switches, failures, the daily limit and the settings page.
 *
 *   node scripts/stripe-mock.mjs & node scripts/email-mock.mjs &
 *   STRIPE_SECRET_KEY=sk_test_mock STRIPE_WEBHOOK_SECRET=whsec_... STRIPE_API_BASE=http://localhost:4545 \
 *     RESEND_API_KEY=re_test_local_key EMAIL_API_BASE=http://localhost:4646 npx next dev
 *   ADMIN_EMAIL=... ADMIN_PASSWORD=... ADMIN_TOTP=... node scripts/e2e-emails.mjs
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { BASE, refuseProduction, owner } from "./e2e-helpers.mjs";
import { signPayload } from "../lib/payments/stripe.js";

refuseProduction();
const STRIPE = process.env.STRIPE_MOCK || "http://localhost:4545";
const MAIL = process.env.EMAIL_MOCK || "http://localhost:4646";
const WHSEC = process.env.STRIPE_WEBHOOK_SECRET || "whsec_local_e2e_secret_0123456789abcdef";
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
const ip = () => `203.0.113.${1 + Math.floor(Math.random() * 250)}`;
const pub = async (path, body, headers = {}) => {
  const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip(), ...headers }, body: JSON.stringify(body || {}) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
const page = async (path) => (await (await fetch(`${BASE}${path}`)).text()).replace(/<!-- -->/g, "");
/* match without dumping the whole page into the error */
const text = (html) => html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const has = (html, re) => assert.ok(re.test(html), `expected ${re} in: …${text(html).slice(-900)}`);
const fp = (html) => (html.match(/fingerprint\\?":\\?"([a-f0-9]{64})/) || [])[1];
const stripe = async (path, method = "GET") => (await fetch(`${STRIPE}${path}`, { method })).json();
let evtN = 0;
async function webhook(object) {
  const raw = JSON.stringify({ id: `evt_mail_${tag}_${++evtN}`, object: "event", type: "checkout.session.completed", livemode: false, data: { object } });
  const r = await fetch(`${BASE}/api/webhooks/stripe`, { method: "POST", headers: { "content-type": "application/json", "stripe-signature": signPayload(raw, WHSEC) }, body: raw });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
/* what the email stand-in received, newest last; `to` filters to one address */
const inbox = async (to) => {
  const all = (await (await fetch(`${MAIL}/emails`)).json()).data;
  return to ? all.filter((m) => m.to === to) : all;
};
const settle = () => new Promise((ok) => setTimeout(ok, 700)); // emails sent after the answer (after())
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
const torontoHour = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", hour: "numeric", hourCycle: "h23" }).format(new Date()));
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";

const admin = await owner();
const settings0 = (await admin("GET", "/api/settings")).data;
const emails0 = q(`SELECT value FROM settings WHERE key = 'emails'`)[0]?.value || null;
const me = q(`SELECT email FROM users WHERE email = ${lit(process.env.ADMIN_EMAIL)}`)[0]?.email;
const business = settings0.business;
await fetch(`${MAIL}/emails`, { method: "DELETE" });
const setEmails = async (p) => admin("POST", "/api/settings", { emails: p });
const setPayments = async (p) => {
  const r = await admin("POST", "/api/settings", { payments: p });
  assert.equal(r.status, 200, JSON.stringify(r.data));
};
await setPayments({ signing: true, cards: true, balanceDays: 14 });

await check("emails won't switch on until there's an address to send from; a test arrives filled in with a sample client", async () => {
  await setEmails({ enabled: false, fromAddress: "", off: [], templates: {} });
  const r = await setEmails({ enabled: true });
  assert.equal(r.status, 400);
  assert.equal(r.data.emails.enabled, false);
  assert.equal((await setEmails({ fromAddress: "not-an-address" })).status, 400);
  const ok = await setEmails({ fromName: "Pétalique Flora", fromAddress: "studio@petalique.test", replyTo: "", reviewUrl: "https://g.page/r/e2e-test/review", dailyLimit: 5000, reminders: { before: 7, onDay: true, after: 2 } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal((await setEmails({ enabled: true })).data.emails.enabled, true);
  const t = await admin("POST", "/api/settings", { emailTest: "booked" });
  assert.equal(t.status, 200, JSON.stringify(t.data));
  const [m] = (await inbox(me)).slice(-1);
  assert.match(m.subject, /^\[Test\] You're booked for Saturday, June 13/);
  assert.equal(m.from, "Pétalique Flora <studio@petalique.test>");
  assert.match(m.text, /^Hi Amira,/);
  assert.match(m.html, /Your booking<\/a>/);
});

async function newQuote(first, over = {}) {
  const r = await admin("POST", "/api/invoices", {
    kind: "quote", customer_name: `${first} ${tag}`, customer_email: `${tag}-${first.toLowerCase()}@example.com`,
    items: [{ section: "Wedding day", name: "Bridal bouquet", qty: 1, price: 1000 }],
    tax_rate: 13, deposit_pct: 30, event_date: "Saturday, June 12, 2027", due_date: "2099-12-31", notes: "Deposit holds the date", ...over,
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
}

let A;
await check("Email to client sends the quote's link in the studio's words and marks the quote sent", async () => {
  A = await newQuote("Noor");
  assert.equal(q(`SELECT status FROM invoices WHERE id = ${A.id}`)[0].status, "draft");
  const r = await admin("PATCH", "/api/invoices", { id: A.id, email: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const [m] = await inbox(`${tag}-noor@example.com`);
  assert.equal(m.subject, `Your quote from ${business.name}: ${A.number}`);
  assert.ok(m.html.includes(`/i/${A.token}`), "the button opens the quote");
  assert.match(m.text, /Here's your quote for Saturday, June 12, 2027\./);
  assert.match(m.text, /sign it on that page and pay the \$339\.00 deposit/);
  if (business.email) assert.equal(m.reply_to, business.email, "replies go to the studio");
  assert.equal(q(`SELECT status FROM invoices WHERE id = ${A.id}`)[0].status, "sent");
  const again = await admin("PATCH", "/api/invoices", { id: A.id, email: true });
  assert.equal(again.status, 409, "a double tap sends once");
  assert.equal((await inbox(`${tag}-noor@example.com`)).length, 1);
  assert.match(q(`SELECT summary FROM activity WHERE entity = 'invoice' AND entity_id = ${A.id} AND action = 'emailed'`)[0].summary, /emailed .* to /);
});

await check("the studio's own wording is used, and a quote with no email address says so", async () => {
  await setEmails({ template: { kind: "quote_sent", subject: "Florals for {first_name} ({number})", body: "Hi {first_name},\n\nHere it is.\n\n{link}" } });
  const B = await newQuote("Sana");
  assert.equal((await admin("PATCH", "/api/invoices", { id: B.id, email: true })).status, 200);
  const [m] = await inbox(`${tag}-sana@example.com`);
  assert.equal(m.subject, `Florals for Sana (${B.number})`);
  assert.match(m.text, /^Hi Sana,\n\nHere it is\./);
  await setEmails({ template: { kind: "quote_sent", reset: true } });
  const C = await newQuote("Mira", { customer_email: "" });
  const r = await admin("PATCH", "/api/invoices", { id: C.id, email: true });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /email address/);
});

let sessionA, orderA;
await check("signing and paying the deposit sends “You're booked” once, with the balance and its due date", async () => {
  const f = fp(await page(`/i/${A.token}`));
  const s = await pub(`/api/public/quotes/${A.token}/sign`, { name: `Noor ${tag}`, agree: true, fingerprint: f });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  sessionA = s.data.url.split("/pay/")[1];
  const paid = await stripe(`/_pay/${sessionA}`, "POST");
  assert.equal((await webhook(paid)).data.result.recorded, true);
  await settle();
  const booked = (await inbox(`${tag}-noor@example.com`)).filter((m) => /You're booked/.test(m.subject));
  assert.equal(booked.length, 1);
  assert.equal(booked[0].subject, "You're booked for Saturday, June 12, 2027");
  assert.match(booked[0].text, /We received your \$339\.00 deposit on /);
  assert.match(booked[0].text, /The balance of \$791\.00 is due by Saturday, May 29\./);
  await webhook(paid); // Stripe sends it again
  await settle();
  assert.equal((await inbox(`${tag}-noor@example.com`)).filter((m) => /You're booked/.test(m.subject)).length, 1);
  orderA = q(`SELECT order_id FROM invoices WHERE id = ${A.id}`)[0].order_id;
  const html = await page(`/i/${A.token}`);
  has(html, /\$339\.00 paid so far\./);
  has(html, /due by May 29, 2027/);
  has(html, /Pay the \$791\.00 balance/);
});

let quoteRemind;
await check("balance reminders are queued once per stage and go out with the amount and the date", async () => {
  // a booking whose balance falls due in 3 days, booked a while ago
  const event = new Date(Date.now() + (14 + 3) * 86400000);
  const eventText = event.toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "America/Toronto" });
  quoteRemind = await newQuote("Hiba", { event_date: eventText });
  await admin("PATCH", "/api/invoices", { id: quoteRemind.id, status: "sent" });
  const s = await pub(`/api/public/quotes/${quoteRemind.token}/sign`, { name: `Hiba ${tag}`, agree: true, fingerprint: fp(await page(`/i/${quoteRemind.token}`)) });
  await webhook(await stripe(`/_pay/${s.data.url.split("/pay/")[1]}`, "POST"));
  await settle();
  // they just got the booking email: no "before" reminder on top of it
  assert.equal((await admin("POST", "/api/admin/upkeep")).status, 200);
  assert.equal(q(`SELECT id FROM email_outbox WHERE invoice_id = ${quoteRemind.id} AND kind LIKE 'balance_%'`).length, 0);
  exec(`UPDATE email_outbox SET sent_at = now() - interval '3 days' WHERE invoice_id = ${quoteRemind.id} AND kind = 'booked'`);
  await admin("POST", "/api/admin/upkeep");
  await admin("POST", "/api/admin/upkeep");
  const rows = q(`SELECT id, kind, status, dedupe_key FROM email_outbox WHERE invoice_id = ${quoteRemind.id} AND kind LIKE 'balance_%'`);
  assert.equal(rows.length, 1, "once, however often the upkeep runs");
  assert.equal(rows[0].kind, "balance_before");
  if (rows[0].status === "queued") {
    // at night it waits for the morning; send it now to read it
    assert.ok(torontoHour < 8 || torontoHour >= 20, "only night holds a reminder");
    assert.equal((await admin("POST", "/api/settings", { emailRetry: rows[0].id })).status, 200);
  }
  const [m] = (await inbox(`${tag}-hiba@example.com`)).filter((x) => /balance/.test(x.subject));
  assert.match(m.subject, /^Your balance for .+ is due /);
  assert.match(m.text, /the balance of \$791\.00 for Q/);
});

await check("a reminder that's been paid in the meantime isn't sent", async () => {
  const id = Number(exec(`INSERT INTO email_outbox (kind, dedupe_key, to_email, to_name, customer_id, invoice_id, send_after)
    SELECT 'balance_due', 'e2e-paid-${tag}', customer_email, customer_name, customer_id, id, now() FROM invoices WHERE id = ${quoteRemind.id} RETURNING id`).split("\n")[0]);
  const orderId = q(`SELECT order_id FROM invoices WHERE id = ${quoteRemind.id}`)[0].order_id;
  const p = await admin("POST", "/api/payments", { order_id: orderId, amount: 791, method: "etransfer", paid_date: new Date().toISOString().slice(0, 10) });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  const r = await admin("POST", "/api/settings", { emailRetry: id });
  assert.equal(r.status, 502);
  assert.equal(q(`SELECT status, error FROM email_outbox WHERE id = ${id}`)[0].error, "Paid since it was queued.");
  has(await page(`/i/${quoteRemind.token}`), /Booked and paid in full/);
});

await check("paying the balance on the booked quote's link records it and sends a receipt", async () => {
  const r = await pub(`/api/public/pay/${A.token}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const paid = await stripe(`/_pay/${r.data.url.split("/pay/")[1]}`, "POST");
  assert.equal(paid.amount_total, 79100);
  assert.equal((await webhook(paid)).data.result.recorded, true);
  await settle();
  const [m] = (await inbox(`${tag}-noor@example.com`)).filter((x) => /Payment received/.test(x.subject));
  assert.equal(m.subject, "Payment received: $791.00");
  assert.match(m.text, /That's everything: nothing more to pay\./);
  assert.equal(q(`SELECT payment_status FROM orders WHERE id = ${orderA}`)[0].payment_status, "paid");
  assert.equal((await pub(`/api/public/pay/${A.token}`)).status, 409);
});

await check("the order form answers once a day per address, with what they asked for", async () => {
  const email = `${tag}-form@example.com`;
  const form = (n) => ({
    customer_name: `Form ${tag}`, email, phone: "", delivery_date: "2027-02-12", products: ["Rose Bouquet"], quantity: "1 dozen",
    preferred_contact: "Email", fulfillment_type: "pickup", submission_key: `${tag}-form-${n}`,
  });
  assert.equal((await pub("/api/public/orders", form(1))).status, 200);
  assert.equal((await pub("/api/public/orders", form(2))).status, 200);
  await settle();
  const got = await inbox(email);
  assert.equal(got.length, 1);
  assert.equal(got[0].subject, "We got your request");
  assert.match(got[0].text, /What you asked for: Rose Bouquet for Friday, February 12\./);
});

async function deliveredOrder(first, { photo = false, email } = {}) {
  const r = await admin("POST", "/api/orders", {
    customer_name: `${first} ${tag}`, email: email || `${tag}-${first.toLowerCase()}@example.com`, delivery_date: "2027-01-20",
    items_desc: "Peony arrangement", address: "100 City Centre Dr, Mississauga", fulfillment_type: "delivery",
    recipient_name: "Layla", total: 120,
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  if (photo) {
    const m = await admin("POST", "/api/media", { entity: "order", entity_id: r.data.id, kind: "delivery", data: PNG, width: 2, height: 2 });
    assert.equal(m.status, 200, JSON.stringify(m.data));
  }
  return r.data.id;
}

let orderP;
await check("a delivery marked delivered emails the client with the door photo, and a review request waits for the morning", async () => {
  orderP = await deliveredOrder("Dana", { photo: true });
  assert.equal((await admin("PATCH", "/api/orders", { id: orderP, status: "delivered" })).status, 200);
  await settle();
  const [m] = await inbox(`${tag}-dana@example.com`);
  assert.equal(m.subject, "Your flowers were delivered");
  assert.match(m.text, /Your flowers for Layla were delivered today at /);
  const token = q(`SELECT token FROM media WHERE entity = 'order' AND entity_id = ${orderP} AND kind = 'delivery'`)[0].token;
  assert.ok(m.html.includes(`/p/${token}`), "the photo's link is in the email");
  assert.match(m.html, /See the photo<\/a>/);
  const [rev] = q(`SELECT status, send_after FROM email_outbox WHERE order_id = ${orderP} AND kind = 'review'`);
  assert.equal(rev.status, "queued");
  assert.ok(new Date(rev.send_after) > new Date(), "tomorrow morning, not now");
});

await check("without a photo the delivery note waits for one, and goes the moment it's added", async () => {
  const id = await deliveredOrder("Rami");
  await admin("PATCH", "/api/orders", { id, status: "delivered" });
  await settle();
  assert.equal((await inbox(`${tag}-rami@example.com`)).length, 0);
  assert.equal(q(`SELECT status FROM email_outbox WHERE order_id = ${id} AND kind = 'delivered'`)[0].status, "queued");
  const ph = await admin("POST", "/api/media", { entity: "order", entity_id: id, kind: "delivery", data: PNG, width: 2, height: 2 });
  assert.equal(ph.status, 200);
  await settle();
  const [m] = await inbox(`${tag}-rami@example.com`);
  assert.ok(m, "sent once the photo arrived");
  assert.match(m.html, /\/p\/[A-Za-z0-9_-]{20,}/);
});

await check("a review request links to Google and to a signed unsubscribe that works with one click", async () => {
  const [rev] = q(`SELECT id FROM email_outbox WHERE order_id = ${orderP} AND kind = 'review'`);
  exec(`UPDATE email_outbox SET send_after = now() WHERE id = ${rev.id}`);
  assert.equal((await admin("POST", "/api/settings", { emailRetry: rev.id })).status, 200);
  const [m] = (await inbox(`${tag}-dana@example.com`)).filter((x) => x.subject === "How did we do?");
  assert.match(m.html, /href="https:\/\/g\.page\/r\/e2e-test\/review"/);
  const unsub = m.headers["List-Unsubscribe"].slice(1, -1);
  assert.equal(m.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  const token = unsub.split("/").pop();
  const tampered = token.replace(/.$/, (c) => (c === "a" ? "b" : "a"));
  assert.equal((await fetch(`${BASE}/api/public/unsubscribe/${tampered}`, { method: "POST", body: "List-Unsubscribe=One-Click", headers: { "content-type": "application/x-www-form-urlencoded" } })).status, 404);
  has(await page(`/u/${token}`), /Stop review requests and offers\?/);
  const r = await fetch(`${BASE}/api/public/unsubscribe/${token}`, { method: "POST", body: "List-Unsubscribe=One-Click", headers: { "content-type": "application/x-www-form-urlencoded" } });
  assert.equal(r.status, 200);
  const customerId = Number(token.split(".")[0]);
  assert.equal(q(`SELECT consent_type FROM customers WHERE id = ${customerId}`)[0].consent_type, "unsubscribed");
  has(await page(`/u/${token}`), /You(&#x27;|')re off the list/);
  // their next order still gets its delivery note, but no review request
  const next = await deliveredOrder("Dana", { photo: true, email: `${tag}-dana@example.com` });
  await admin("PATCH", "/api/orders", { id: next, status: "delivered" });
  await settle();
  const [nextRev] = q(`SELECT id FROM email_outbox WHERE order_id = ${next} AND kind = 'review'`);
  exec(`UPDATE email_outbox SET send_after = now() WHERE id = ${nextRev.id}`);
  const again = await admin("POST", "/api/settings", { emailRetry: nextRev.id });
  assert.equal(again.status, 502);
  assert.equal(q(`SELECT error FROM email_outbox WHERE id = ${nextRev.id}`)[0].error, "The customer asked not to get these.");
  assert.equal((await inbox(`${tag}-dana@example.com`)).filter((x) => x.subject === "Your flowers were delivered").length, 2);
});

await check("an email that's switched off isn't queued, and with emails off the Email button says why", async () => {
  await setEmails({ off: ["delivered"] });
  const id = await deliveredOrder("Omar", { photo: true });
  await admin("PATCH", "/api/orders", { id, status: "delivered" });
  await settle();
  assert.equal(q(`SELECT id FROM email_outbox WHERE order_id = ${id} AND kind = 'delivered'`).length, 0);
  await setEmails({ off: [], enabled: false });
  const D = await newQuote("Yara");
  const r = await admin("PATCH", "/api/invoices", { id: D.id, email: true });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /switched off/);
  await setEmails({ enabled: true });
});

await check("a refused send shows the reason, stays visible and can be tried again", async () => {
  const E = await newQuote("Reject", { customer_email: "reject@example.com" });
  const r = await admin("PATCH", "/api/invoices", { id: E.id, email: true });
  assert.equal(r.status, 502);
  assert.match(r.data.error, /not verified/);
  const [row] = q(`SELECT id, status FROM email_outbox WHERE invoice_id = ${E.id}`);
  assert.equal(row.status, "failed");
  const html = String((await admin("GET", "/settings?tab=emails")).data).replace(/<!-- -->/g, "");
  assert.match(html, /Recent emails/);
  assert.match(html, /Didn&#x27;t go out|Didn't go out/);
  assert.match(html, /not verified/);
  assert.equal((await admin("POST", "/api/settings", { emailRetry: row.id })).status, 502);
  const list = String((await admin("GET", "/invoices")).data);
  assert.match(list, /Email didn(&#x27;|')t go out/);
});

await check("past the daily limit an email waits instead of going out", async () => {
  await setEmails({ dailyLimit: 10 });
  const [{ n }] = q(`SELECT COUNT(*)::int AS n FROM email_outbox WHERE status = 'sent' AND sent_at >= now() - interval '20 hours'`);
  const fill = Math.max(0, 12 - n);
  exec(`INSERT INTO email_outbox (kind, to_email, status, sent_at, payload) SELECT 'inquiry', 'filler@example.com', 'sent', now(), '{"e2e_filler": true}' FROM generate_series(1, ${fill})`);
  const F = await newQuote("Limit");
  const r = await admin("PATCH", "/api/invoices", { id: F.id, email: true });
  assert.equal(r.status, 502);
  assert.match(r.data.error, /limit/);
  assert.equal(q(`SELECT status FROM email_outbox WHERE invoice_id = ${F.id}`)[0].status, "queued");
  exec(`DELETE FROM email_outbox WHERE payload ? 'e2e_filler'`);
  await setEmails({ dailyLimit: 5000 });
});

await check("a quote with no deposit is booked and confirmed by email as soon as it's signed", async () => {
  const G = await newQuote("Lina", { deposit_pct: 0 });
  await admin("PATCH", "/api/invoices", { id: G.id, status: "sent" });
  const s = await pub(`/api/public/quotes/${G.token}/sign`, { name: `Lina ${tag}`, agree: true, fingerprint: fp(await page(`/i/${G.token}`)) });
  assert.equal(s.data.booked, true);
  await settle();
  const [m] = await inbox(`${tag}-lina@example.com`);
  assert.equal(m.subject, "You're booked for Saturday, June 12, 2027");
  assert.doesNotMatch(m.text, /deposit/);
  assert.match(m.text, /The balance of \$1,130\.00 is due by Saturday, May 29\./);
});

await check("the health page and the privacy notice know about emails", async () => {
  const sys = String((await admin("GET", "/settings?tab=system")).data).replace(/<!-- -->/g, "");
  has(sys, /Emails to clients/);
  // the refused send earlier in this run shows up as a warning; otherwise it names the address
  has(sys, /studio@petalique\.test|didn(&#x27;|')t go out this week/);
  const priv = await page("/privacy");
  has(priv, /go out through Resend/);
});

// put things back the way they were
exec(`UPDATE settings SET value = ${emails0 ? lit(JSON.stringify(emails0)) + "::jsonb" : "'{}'::jsonb"} WHERE key = 'emails'`);
await setPayments({ signing: settings0.payments.signing, cards: settings0.payments.cards, balanceDays: settings0.payments.balanceDays });
console.log(`\n${passed} email checks passed`);
