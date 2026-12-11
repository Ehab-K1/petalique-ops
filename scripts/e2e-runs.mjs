/*
 * End-to-end checks for delivery runs, against a running app and the local
 * database: planning a day into runs, the courier's private link (what it shows
 * and what it doesn't), delivered with a photo, couldn't deliver, trying again,
 * a new link, an ended run, and deleting a run.
 *
 *   ADMIN_EMAIL=... ADMIN_PASSWORD=... ADMIN_TOTP=... node scripts/e2e-runs.mjs
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { BASE, refuseProduction, owner } from "./e2e-helpers.mjs";

refuseProduction();
const MAIL = process.env.EMAIL_MOCK || "http://localhost:4646";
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
const ip = () => `192.0.2.${1 + Math.floor(Math.random() * 250)}`;
const courier = async (token, body) => {
  const r = await fetch(`${BASE}/api/public/runs/${token}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip() }, body: JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
const page = async (path) => (await (await fetch(`${BASE}${path}`)).text()).replace(/<!-- -->/g, "");
const visible = (html) => html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const has = (html, re) => assert.ok(re.test(html), `expected ${re} in: …${visible(html).slice(0, 900)}`);
const settle = () => new Promise((ok) => setTimeout(ok, 700));
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;

const admin = await owner();
// a day of its own, so each run of these checks starts from an empty day
const date = new Date(Date.now() + (30 + (Date.now() % 600)) * 86400000).toISOString().slice(0, 10);
const emails0 = q(`SELECT value FROM settings WHERE key = 'emails'`)[0]?.value || null;
await admin("POST", "/api/settings", { emails: { fromAddress: "studio@petalique.test", fromName: "Pétalique Flora", off: [], dailyLimit: 5000 } });
await admin("POST", "/api/settings", { emails: { enabled: true } });

async function order(first, over = {}) {
  const r = await admin("POST", "/api/orders", {
    customer_name: `${first} ${tag}`, email: `${tag}-${first.toLowerCase()}@example.com`, phone: "905-555-0100", delivery_date: date,
    items_desc: "Garden rose arrangement", fulfillment_type: "delivery", total: 120, card_message: `Secret note for ${first} ${tag}`,
    ...over,
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.id;
}

let A, B, C, P, run1;
await check("a day's deliveries are grouped by postal area for planning; pickups stay out", async () => {
  A = await order("Afra", { address: "1 Square One Dr, Mississauga, ON L5B 2C9", delivery_time: "14:00", recipient_name: "Layla Q" });
  B = await order("Bilal", { address: "100 City Centre Dr, Mississauga, ON L5B 2C9", delivery_time: "09:30" });
  C = await order("Cyrus", { address: "3045 Southcreek Rd, Mississauga, ON L4X 2X6", notes: "Delivery window: evening\nBuzz 204" });
  P = await order("Pia", { fulfillment_type: "pickup", address: "" });
  const html = String((await admin("GET", `/orders/runs?date=${date}`)).data).replace(/<!-- -->/g, "");
  has(html, /To plan/);
  has(html, /L5B · Mississauga/);
  has(html, /L4X · Mississauga/);
  has(html, new RegExp(`Layla Q`));
  assert.ok(!visible(html).includes(`Pia ${tag}`), "a pickup isn't a delivery");
});

await check("a run takes the ticked deliveries in time order and gets a private link", async () => {
  const r = await admin("POST", "/api/runs", { date, order_ids: [C, A, B], courier_name: "Ali Rahman", courier_phone: "647-555-0123" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  run1 = r.data;
  assert.equal(r.data.added, 3);
  assert.match(r.data.token, /^[A-Za-z0-9_-]{30,}$/);
  const stops = q(`SELECT order_id FROM delivery_stops WHERE run_id = ${run1.id} ORDER BY position`).map((s) => s.order_id);
  assert.deepEqual(stops, [B, A, C], "9:30, then 2 p.m., then the evening window");
  const [run] = q(`SELECT name, expires_at > ${lit(date)}::date + interval '1 day' AS open_long FROM delivery_runs WHERE id = ${run1.id}`);
  assert.equal(run.name, "Run 1");
  assert.equal(run.open_long, true, "the link lasts through the day after the run");
  const again = await admin("POST", "/api/runs", { date, order_ids: [A] });
  assert.equal(again.status, 409, "an order can't be on two runs at once");
  const pickup = await admin("POST", "/api/runs", { date, order_ids: [P] });
  assert.equal(pickup.status, 409, "a pickup can't go on a run");
});

await check("the courier's page shows names, addresses, times and notes, never prices or card messages", async () => {
  const html = await page(`/r/${run1.token}`);
  const text = visible(html);
  has(text, /Ali Rahman/);
  has(text, /Layla Q/);
  has(text, /from Afra/);
  has(text, /1 Square One Dr, Mississauga, ON L5B 2C9/);
  has(text, /9:30/);
  has(text, /Evening/);
  has(text, /Buzz 204/);
  assert.ok(!html.includes(`Secret note for`), "card messages stay private");
  assert.ok(!/\$120/.test(html), "no prices");
  assert.ok(!/Delivery window:/.test(text), "the window shows as a time, not as a raw note");
  has(html, /google\.com\/maps\/dir\/\?api=1/);
  const res = await fetch(`${BASE}/r/${run1.token}`);
  assert.match(res.headers.get("x-robots-tag") || "", /noindex/);
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
});

await check("leaving the studio marks the run's orders out for delivery", async () => {
  const r = await courier(run1.token, { action: "start" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.moved, 3);
  assert.deepEqual(q(`SELECT DISTINCT status FROM orders WHERE id IN (${A}, ${B}, ${C})`).map((x) => x.status), ["out_for_delivery"]);
  assert.ok(q(`SELECT opened_at FROM delivery_runs WHERE id = ${run1.id}`)[0].opened_at);
});

const stopOf = (orderId, runId = run1.id) => q(`SELECT id, status, reason, note, media_id FROM delivery_stops WHERE run_id = ${runId} AND order_id = ${orderId}`)[0];

await check("delivered with a photo: the order is done, the photo is on it, and the client gets it by email", async () => {
  await fetch(`${MAIL}/emails`, { method: "DELETE" }).catch(() => {});
  const s = stopOf(B);
  const r = await courier(run1.token, { action: "delivered", stop_id: s.id, photo: PNG, thumb: PNG, width: 2, height: 2, note: "Left with the concierge" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const after = stopOf(B);
  assert.equal(after.status, "delivered");
  assert.equal(after.note, "Left with the concierge");
  const [o] = q(`SELECT status, fulfilled_at FROM orders WHERE id = ${B}`);
  assert.equal(o.status, "delivered");
  assert.ok(o.fulfilled_at);
  const [m] = q(`SELECT kind, token, created_by_name FROM media WHERE id = ${after.media_id}`);
  assert.equal(m.kind, "delivery");
  assert.equal(m.created_by_name, "Ali Rahman (courier)");
  const [log] = q(`SELECT user_name, summary FROM activity WHERE entity = 'order' AND entity_id = ${B} AND summary LIKE 'delivered order%' ORDER BY id DESC LIMIT 1`);
  assert.equal(log.user_name, "Ali Rahman (courier)");
  assert.match(log.summary, /delivered order .* with a photo at the door: “Left with the concierge”/);
  await settle();
  const mail = (await (await fetch(`${MAIL}/emails`)).json()).data.find((x) => x.to === `${tag}-bilal@example.com`);
  assert.ok(mail, "the delivery note went out");
  assert.ok(mail.html.includes(`/p/${m.token}`), "with the door photo");
  assert.equal((await courier(run1.token, { action: "delivered", stop_id: s.id })).data.already, true, "a second tap changes nothing");
});

await check("couldn't deliver: the studio sees why in the bell, and trying again clears it", async () => {
  const s = stopOf(C);
  assert.equal((await courier(run1.token, { action: "failed", stop_id: s.id })).status, 400, "a reason is needed");
  assert.equal((await courier(run1.token, { action: "failed", stop_id: s.id, reason: "other" })).status, 400, "“something else” needs words");
  const r = await courier(run1.token, { action: "failed", stop_id: s.id, reason: "no_answer", note: "Buzzed twice" });
  assert.equal(r.status, 200);
  const [o] = q(`SELECT status, needs_check FROM orders WHERE id = ${C}`);
  assert.equal(o.status, "out_for_delivery");
  assert.match(o.needs_check, /^Courier couldn't deliver: No one home \(“Buzzed twice”\)\. Run 1, Ali Rahman\./);
  const bell = await admin("GET", "/api/notifications");
  assert.ok(bell.data.items.some((i) => i.href === `/orders/${C}` && /Courier couldn't deliver/.test(i.sub)));
  const html = String((await admin("GET", `/orders/runs?date=${date}`)).data).replace(/<!-- -->/g, "");
  has(html, /Couldn(&#x27;|')t deliver: No one home/);
  const back = await courier(run1.token, { action: "retry", stop_id: s.id });
  assert.equal(back.status, 200);
  assert.equal(stopOf(C).status, "pending");
  assert.equal(q(`SELECT needs_check FROM orders WHERE id = ${C}`)[0].needs_check, "");
});

await check("the studio reorders, takes stops off, but can't take off one that's done", async () => {
  const ids = q(`SELECT id, order_id, status FROM delivery_stops WHERE run_id = ${run1.id} ORDER BY position`);
  const done = ids.filter((s) => s.status !== "pending").map((s) => s.id);
  const pend = ids.filter((s) => s.status === "pending").map((s) => s.id).reverse();
  assert.equal((await admin("PATCH", "/api/runs", { id: run1.id, order: [...done, ...pend] })).status, 200);
  assert.deepEqual(q(`SELECT order_id FROM delivery_stops WHERE run_id = ${run1.id} ORDER BY position`).map((s) => s.order_id), [B, C, A]);
  assert.equal((await admin("PATCH", "/api/runs", { id: run1.id, remove: B })).status, 409);
  assert.equal((await admin("PATCH", "/api/runs", { id: run1.id, remove: A })).status, 200);
  assert.equal(q(`SELECT id FROM delivery_stops WHERE run_id = ${run1.id} AND order_id = ${A}`).length, 0);
  const add = await admin("PATCH", "/api/runs", { id: run1.id, add: [A] });
  assert.equal(add.data.added, 1);
});

await check("a stop from another run, or a made-up link, gets nothing", async () => {
  const D = await order("Dora", { address: "6677 Meadowvale Town Centre Cir, Mississauga, ON L5N 2R5" });
  const r2 = await admin("POST", "/api/runs", { date, order_ids: [D], name: "Late run" });
  assert.equal(r2.status, 200);
  const other = stopOf(D, r2.data.id);
  assert.equal((await courier(run1.token, { action: "delivered", stop_id: other.id })).status, 404);
  assert.equal((await courier("x".repeat(32), { action: "start" })).status, 404);
  assert.equal(stopOf(D, r2.data.id).status, "pending");
  // deleting a run frees what wasn't done
  assert.equal((await admin("DELETE", "/api/runs", { id: r2.data.id })).status, 200);
  assert.equal(q(`SELECT id FROM delivery_stops WHERE order_id = ${D}`).length, 0);
  has(visible(await page(`/r/${r2.data.token}`)), /This link doesn't work/);
});

await check("a new link replaces the old one, and a run that's ended stops taking changes", async () => {
  const fresh = await admin("PATCH", "/api/runs", { id: run1.id, newLink: true });
  assert.equal(fresh.status, 200);
  assert.notEqual(fresh.data.token, run1.token);
  assert.equal((await courier(run1.token, { action: "start" })).status, 404);
  has(visible(await page(`/r/${run1.token}`)), /This link doesn't work/);
  exec(`UPDATE delivery_runs SET expires_at = now() - interval '1 minute' WHERE id = ${run1.id}`);
  const s = stopOf(A);
  assert.equal((await courier(fresh.data.token, { action: "delivered", stop_id: s.id })).status, 410);
  has(visible(await page(`/r/${fresh.data.token}`)), /This run has ended/);
  exec(`UPDATE delivery_runs SET expires_at = now() + interval '1 day' WHERE id = ${run1.id}`);
});

await check("the Orders list links each day to its runs", async () => {
  const html = String((await admin("GET", "/orders")).data);
  assert.ok(html.includes(`/orders/runs?date=`), "a Plan delivery runs link");
});

exec(`UPDATE settings SET value = ${emails0 ? lit(JSON.stringify(emails0)) + "::jsonb" : "'{}'::jsonb"} WHERE key = 'emails'`);
console.log(`\n${passed} delivery run checks passed`);
