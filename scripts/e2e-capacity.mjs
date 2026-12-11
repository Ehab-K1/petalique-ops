/*
 * End-to-end checks for rentals, date limits and the calendar feed, against a
 * running app and the local database: holds and bookings from quotes, a piece
 * that can't be promised twice at signing, freeing it up again, the pickup list,
 * limits warning while quoting and on Today, and a person's calendar link.
 *
 *   ADMIN_EMAIL=... ADMIN_PASSWORD=... ADMIN_TOTP=... node scripts/e2e-capacity.mjs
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
const ip = () => `198.51.100.${1 + Math.floor(Math.random() * 250)}`;
const pub = async (path, body) => {
  const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip() }, body: JSON.stringify(body || {}) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
const page = async (path) => (await (await fetch(`${BASE}${path}`)).text()).replace(/<!-- -->/g, "");
const fp = (html) => (html.match(/fingerprint\\?":\\?"([a-f0-9]{64})/) || [])[1];
const visible = (html) => String(html).replace(/<!-- -->/g, "").replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const has = (html, re) => assert.ok(re.test(html), `expected ${re} in: …${visible(html).slice(0, 900)}`);
const addDays = (iso, n) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const longDay = (iso) => { const [y, m, d] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }); };
const today = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);

const admin = await owner();
const settings0 = (await admin("GET", "/api/settings")).data;
await admin("POST", "/api/settings", { payments: { signing: true, cards: false } });
const limits0 = q(`SELECT value FROM settings WHERE key = 'date_limits'`)[0]?.value?.rules || [];

// a day far enough out to be empty, the same for every piece below
const D = addDays(today, 200 + (Date.now() % 300));
let wall;
await check("a rental piece is added with how many there are and the days it's away", async () => {
  const r = await admin("POST", "/api/rentals", { name: `Flower wall ${tag}`, quantity: 1, days_before: 1, days_after: 1, price: 450 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  wall = r.data.id;
  const html = visible((await admin("GET", "/inventory?tab=rentals")).data);
  has(html, new RegExp(`Flower wall ${tag}`));
  has(html, /1 before, 1 after/);
});

async function quote(first, over = {}) {
  const r = await admin("POST", "/api/invoices", {
    kind: "quote", customer_name: `${first} ${tag}`, customer_email: `${tag}-${first.toLowerCase()}@example.com`,
    items: [{ name: "Ceremony florals", qty: 1, price: 800 }, { name: `Flower wall ${tag}`, qty: 1, price: 450, rental_id: wall, rental_date: "" }],
    tax_rate: 13, deposit_pct: 0, event_date: longDay(D), due_date: addDays(today, 30), ...over,
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  await admin("PATCH", "/api/invoices", { id: r.data.id, status: "sent" });
  return r.data;
}
const bookings = (invoiceId) => q(`SELECT status, start_date::text AS s, end_date::text AS e, order_id FROM rental_bookings WHERE invoice_id = ${invoiceId} ORDER BY id`);
const cap = (body) => admin("POST", "/api/capacity", body);

let A, B;
await check("an open quote holds the piece over its days; a second quote sees the hold but isn't stopped", async () => {
  A = await quote("Amal");
  const [b] = bookings(A.id);
  assert.deepEqual([b.status, b.s.slice(0, 10), b.e.slice(0, 10)], ["hold", addDays(D, -1), addDays(D, 1)]);
  const c = await cap({ event_date: longDay(D), items: [{ name: "Flower wall", qty: 1, rental_id: wall }] });
  const [line] = c.data.rentals;
  assert.equal(line.ok, true);
  assert.equal(line.free, 1);
  assert.equal(line.held, 1);
  assert.ok(line.conflicts.some((x) => x.number === A.number && x.status === "hold"));
  B = await quote("Bina");
  assert.equal(bookings(B.id)[0].status, "hold");
});

await check("signing books the piece; then it can't be promised to anyone else on overlapping days", async () => {
  const s = await pub(`/api/public/quotes/${A.token}/sign`, { name: `Amal ${tag}`, agree: true, fingerprint: fp(await page(`/i/${A.token}`)) });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.equal(s.data.booked, true);
  const [b] = bookings(A.id);
  assert.equal(b.status, "booked");
  assert.ok(b.order_id, "the booking knows its order");
  const c = await cap({ invoice_id: B.id, event_date: longDay(D), items: [{ name: "Flower wall", qty: 1, rental_id: wall }] });
  assert.equal(c.data.rentals[0].ok, false);
  assert.equal(c.data.rentals[0].free, 0);
  assert.ok(c.data.rentals[0].conflicts.some((x) => x.number === A.number && x.status === "booked"));
  const sb = await pub(`/api/public/quotes/${B.token}/sign`, { name: `Bina ${tag}`, agree: true, fingerprint: fp(await page(`/i/${B.token}`)) });
  assert.equal(sb.status, 409);
  assert.match(sb.data.error, new RegExp(`Flower wall ${tag} is no longer free`));
  // a day after the window is free; the day the piece comes back isn't
  const later = await cap({ event_date: longDay(addDays(D, 3)), items: [{ name: "Flower wall", qty: 1, rental_id: wall }] });
  assert.equal(later.data.rentals[0].ok, true);
  const clash = await cap({ event_date: longDay(addDays(D, 2)), items: [{ name: "Flower wall", qty: 1, rental_id: wall }] });
  assert.equal(clash.data.rentals[0].ok, false, "set-up for the 2nd day meets the 1st booking's return day");
});

await check("a rental's day is part of what's signed: moving it asks the client to sign again", async () => {
  const C = await quote("Cora", { event_date: longDay(addDays(D, 40)), deposit_pct: 30 });
  await admin("POST", "/api/settings", { payments: { cards: true } });
  const s = await pub(`/api/public/quotes/${C.token}/sign`, { name: `Cora ${tag}`, agree: true, fingerprint: fp(await page(`/i/${C.token}`)) });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.equal(q(`SELECT status FROM invoices WHERE id = ${C.id}`)[0].status, "signed");
  assert.equal(bookings(C.id)[0].status, "booked", "signed holds the piece firmly");
  const inv = q(`SELECT * FROM invoices WHERE id = ${C.id}`)[0];
  const items = inv.items.map((it) => (it.rental_id ? { ...it, rental_date: addDays(D, 41) } : it));
  const e = await admin("PATCH", "/api/invoices", { ...inv, id: C.id, edit: true, items, due_date: String(inv.due_date).slice(0, 10), issue_date: String(inv.issue_date).slice(0, 10) });
  assert.equal(e.status, 200, JSON.stringify(e.data));
  assert.equal(q(`SELECT status FROM invoices WHERE id = ${C.id}`)[0].status, "sent");
  const [b] = bookings(C.id);
  assert.deepEqual([b.status, b.s.slice(0, 10)], ["hold", addDays(D, 40)], "back to a hold, on the new day");
  await admin("POST", "/api/settings", { payments: { cards: false } });
});

await check("declining, deleting or converting a quote moves its bookings with it", async () => {
  // A declined: the piece is free again and B can sign
  await admin("PATCH", "/api/invoices", { id: A.id, status: "declined" });
  assert.equal(bookings(A.id).length, 0);
  const sb = await pub(`/api/public/quotes/${B.token}/sign`, { name: `Bina ${tag}`, agree: true, fingerprint: fp(await page(`/i/${B.token}`)) });
  assert.equal(sb.status, 200, JSON.stringify(sb.data));
  assert.equal(bookings(B.id)[0].status, "booked");
  // B converted into an invoice: the booking follows, once
  const conv = await admin("PATCH", "/api/invoices", { id: B.id, convert: true });
  assert.equal(conv.status, 200, JSON.stringify(conv.data));
  assert.equal(bookings(B.id).length, 0);
  assert.equal(bookings(conv.data.id).length, 1);
  assert.equal(bookings(conv.data.id)[0].status, "booked");
  // deleting the invoice frees it; restoring books it again
  await admin("DELETE", "/api/invoices", { id: conv.data.id });
  assert.equal(bookings(conv.data.id).length, 0);
  await admin("PATCH", "/api/invoices", { id: conv.data.id, restore: true });
  assert.equal(bookings(conv.data.id)[0].status, "booked");
});

await check("the pickup list sends pieces out and takes them back", async () => {
  const soon = addDays(today, 3);
  const r = await admin("POST", "/api/rentals", { name: `Gold arch ${tag}`, quantity: 2, days_before: 0, days_after: 1 });
  const arch = r.data.id;
  const E = await quote("Esme", { event_date: longDay(soon), items: [{ name: `Gold arch ${tag}`, qty: 2, price: 200, rental_id: arch }] });
  await pub(`/api/public/quotes/${E.token}/sign`, { name: `Esme ${tag}`, agree: true, fingerprint: fp(await page(`/i/${E.token}`)) });
  const [b] = q(`SELECT id, status FROM rental_bookings WHERE invoice_id = ${E.id}`);
  assert.equal(b.status, "booked");
  let html = visible(String((await admin("GET", "/inventory?tab=rentals")).data));
  has(html, new RegExp(`Going out this week .*2 × Gold arch ${tag}`));
  assert.equal((await admin("PATCH", "/api/rentals", { booking: b.id, status: "out" })).status, 200);
  assert.equal(q(`SELECT status FROM rental_bookings WHERE id = ${b.id}`)[0].status, "out");
  html = visible(String((await admin("GET", "/inventory?tab=rentals")).data));
  has(html, new RegExp(`Out now .*2 × Gold arch ${tag}`));
  // editing the quote now doesn't make a second booking for a piece that's out
  await admin("PATCH", "/api/invoices", { id: E.id, status: "accepted" });
  assert.equal(q(`SELECT COUNT(*)::int AS n FROM rental_bookings WHERE invoice_id = ${E.id}`)[0].n, 1);
  assert.equal((await admin("PATCH", "/api/rentals", { booking: b.id, status: "back" })).status, 200);
  assert.equal(q(`SELECT status FROM rental_bookings WHERE id = ${b.id}`)[0].status, "back");
  const today_html = visible(String((await admin("GET", "/")).data));
  assert.ok(!new RegExp(`Gold arch ${tag}.*should be back`).test(today_html));
});

await check("date limits warn while quoting and show on Today when a day is full", async () => {
  const day = addDays(today, 4);
  const save = await admin("POST", "/api/settings", { limits: [
    ...limits0,
    { label: `Boxes ${tag}`, counts: "items", words: `box-${tag}`, period: "day", max: 3 },
    { label: `Galas ${tag}`, counts: "events", words: `gala-${tag}`, period: "month", max: 1 },
  ] });
  assert.equal(save.status, 200, JSON.stringify(save.data));
  for (const n of [2, 1]) {
    await admin("POST", "/api/orders", { customer_name: `Box buyer ${tag}`, delivery_date: day, items_desc: `${n}× box-${tag}`, fulfillment_type: "pickup", total: 50 });
  }
  const c = await cap({ event_date: longDay(day), items: [{ name: `box-${tag} large`, qty: 2 }] });
  const lim = c.data.limits.find((l) => l.label === `Boxes ${tag}`);
  assert.deepEqual([lim.used, lim.add, lim.after, lim.max, lim.over], [3, 2, 5, 3, true]);
  const html = visible(String((await admin("GET", "/")).data));
  has(html, new RegExp(`is full: 3 of 3 boxes ${tag.toLowerCase()}`));
  // counting orders, by month
  const month = addDays(today, 150);
  await admin("POST", "/api/orders", { customer_name: `Gala ${tag}`, delivery_date: month, items_desc: "Centrepieces", occasion: `gala-${tag}`, fulfillment_type: "delivery", total: 900 });
  const g = await cap({ event_date: longDay(month), items: [{ name: `gala-${tag} florals`, qty: 1 }] });
  const gl = g.data.limits.find((l) => l.label === `Galas ${tag}`);
  assert.deepEqual([gl.used, gl.after, gl.over], [1, 2, true]);
  const set = String((await admin("GET", "/settings?tab=limits")).data);
  assert.ok(set.includes(`value="Boxes ${tag}"`), "the limit is in the form");
  has(visible(set), new RegExp(`3 of 3 boxes ${tag.toLowerCase()}`), "and in Filling up");
  await admin("POST", "/api/settings", { limits: limits0 });
});

await check("a person's calendar link serves the studio's days to their calendar app, and stops when turned off", async () => {
  // a booking inside the feed's six months
  const F = await quote("Fara", { event_date: longDay(addDays(today, 10)) });
  await pub(`/api/public/quotes/${F.token}/sign`, { name: `Fara ${tag}`, agree: true, fingerprint: fp(await page(`/i/${F.token}`)) });
  assert.equal(bookings(F.id)[0].status, "booked");
  const r = await admin("POST", "/api/auth/account", { action: "calendar_new" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const url = `/api/calendar/${r.data.token}.ics`;
  const res = await fetch(`${BASE}${url}`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/calendar/);
  const ics = await res.text();
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /\r\nEND:VCALENDAR\r\n$/);
  assert.match(ics, /SUMMARY:Pickup: Box buyer/);
  assert.match(ics, new RegExp(`SUMMARY:Rental out: Flower wall ${tag} \\(Fara ${tag}\\)`));
  assert.match(ics, new RegExp(`SUMMARY:Rental back: Flower wall ${tag}`));
  assert.ok(ics.split("\r\n").every((l) => Buffer.byteLength(l, "utf8") <= 75), "long lines are folded");
  const acct = visible(String((await admin("GET", "/account")).data));
  has(acct, /The studio's calendar in yours/);
  assert.equal((await admin("POST", "/api/auth/account", { action: "calendar_off" })).status, 200);
  assert.equal((await fetch(`${BASE}${url}`)).status, 404);
});

await admin("POST", "/api/settings", { payments: { signing: settings0.payments.signing, cards: settings0.payments.cards } });
console.log(`\n${passed} rental, limit and calendar checks passed`);
