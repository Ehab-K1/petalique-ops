/*
 * End-to-end checks for sign-in security and the privacy tools, against a
 * running server + database (local: see scripts/neon-local.mjs).
 *
 *   BASE=http://localhost:3000 ADMIN_EMAIL=... ADMIN_PASSWORD=... ADMIN_TOTP=... node scripts/e2e-security.mjs
 *
 * Creates its own uniquely-named people and records, and puts the studio's
 * sign-in rules back the way it found them. Never point it at production.
 */
import assert from "node:assert/strict";
import { BASE, refuseProduction, signIn, session, owner, client } from "./e2e-helpers.mjs";
import { totp } from "../lib/security/totp.js";

refuseProduction();
const tag = Date.now().toString(36);
let passed = 0;
async function check(name, fn) {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
}
// a different network address per scenario, so address-based limits don't spill between them
const freshIp = () => `203.0.${Math.floor(Math.random() * 255)}.${1 + Math.floor(Math.random() * 253)}`;
const from = (ip) => ({ headers: { "x-forwarded-for": ip } });
const raw = (path, init = {}) => fetch(`${BASE}${path}`, { redirect: "manual", ...init });

const admin = await owner();
assert.equal((await admin("GET", "/api/settings")).status, 200, "the owner is signed in");

/* just the first answer from the sign-in form */
async function firstStep(email, password, ip = freshIp()) {
  const r = await raw("/api/auth/login", {
    method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify({ email, password }),
  });
  return { status: r.status, cookie: r.headers.get("set-cookie"), data: await r.json() };
}
const step = async (ticket, body) => {
  const r = await raw("/api/auth/login/step", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ticket, ...body }) });
  return { status: r.status, cookie: r.headers.get("set-cookie"), data: await r.json() };
};

async function addPerson(label, role = "staff") {
  const email = `${label}-${tag}@example.com`;
  const temp = `temporary ${label} ${tag} words`;
  const chosen = `${label} ${tag} arranges ranunculus daily`;
  const r = await admin("POST", "/api/users", { name: `${label} ${tag}`, email, password: temp, role });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const s = await signIn(email, temp, { ...from(freshIp()), newPassword: chosen });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  return { id: r.data.id, email, password: chosen };
}
const dana = await addPerson("dana");
const rio = await addPerson("rio");

await check("pages send a strict content security policy with a fresh nonce, and the standard headers", async () => {
  const r = await raw("/login");
  const csp = r.headers.get("content-security-policy") || "";
  assert.match(csp, /script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  for (const d of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-src 'none'"]) {
    assert.ok(csp.includes(d), `CSP has ${d}`);
  }
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.match(r.headers.get("strict-transport-security") || "", /max-age=63072000; includeSubDomains/);
  assert.match(r.headers.get("permissions-policy") || "", /camera=\(self\), microphone=\(\), geolocation=\(\)/);
  assert.equal(r.headers.get("cross-origin-opener-policy"), "same-origin");
  assert.equal(r.headers.get("x-powered-by"), null);
  const nonce = csp.match(/'nonce-([^']+)'/)[1];
  assert.ok((await r.text()).includes(`nonce="${nonce}"`), "the page's scripts carry the nonce");
  const again = (await raw("/login")).headers.get("content-security-policy").match(/'nonce-([^']+)'/)[1];
  assert.notEqual(again, nonce);
});

await check("the order form can be embedded on the studio's website; nothing else can", async () => {
  const r = await raw("/order");
  assert.match(r.headers.get("content-security-policy"), /frame-ancestors https:/);
  assert.equal(r.headers.get("x-frame-options"), null);
});

await check("the privacy notice is public and names where to complain", async () => {
  const r = await raw("/privacy");
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.ok(html.includes("priv.gc.ca"));
  assert.ok(!/noindex/.test(r.headers.get("x-robots-tag") || ""));
});

await check("requests from other websites can't act on someone's sign-in", async () => {
  const s = await signIn(rio.email, rio.password, from(freshIp()));
  const cookie = s.cookie;
  const evil = await raw("/api/auth/logout", { method: "POST", headers: { origin: "https://evil.example", cookie } });
  assert.equal(evil.status, 403);
  const evil2 = await raw("/api/customers", {
    method: "POST", headers: { "sec-fetch-site": "cross-site", "content-type": "application/json", cookie }, body: JSON.stringify({ name: "x" }),
  });
  assert.equal(evil2.status, 403);
  const same = await raw("/api/auth/account", {
    method: "POST", headers: { origin: BASE, "sec-fetch-site": "same-origin", "content-type": "application/json", cookie }, body: JSON.stringify({ action: "nope" }),
  });
  assert.equal(same.status, 400, "same-site requests go through");
  assert.equal((await client(cookie)("GET", "/api/settings")).status, 200, "the session survived");
  await raw("/api/auth/logout", { method: "POST", headers: { cookie } });
});

await check("a wrong password and an unknown email get the same answer", async () => {
  const ip = freshIp();
  const a = await signIn(`nobody-${tag}@example.com`, "copper vase on the north window", from(ip));
  const b = await signIn(dana.email, "copper vase on the north window", from(ip));
  assert.equal(a.status, 401);
  assert.equal(b.status, 401);
  assert.equal(a.data.error, b.data.error);
});

await check("repeated wrong passwords lock that email on that network, not everywhere", async () => {
  const ip = freshIp();
  for (let i = 0; i < 8; i++) assert.equal((await signIn(dana.email, `wrong guess number ${i}`, from(ip))).status, 401);
  const blocked = await signIn(dana.email, dana.password, from(ip));
  assert.equal(blocked.status, 429, "even the right password waits");
  assert.equal((await signIn(dana.email, dana.password, from(freshIp()))).status, 200, "the person can still get in from elsewhere");
});

await check("signing out ends the session on the server; an old or altered cookie doesn't work", async () => {
  const s = await signIn(dana.email, dana.password, from(freshIp()));
  const call = client(s.cookie);
  assert.equal((await call("GET", "/api/settings")).status, 200);
  const [name, value] = s.cookie.split("=");
  const altered = `${name}=${value.slice(0, 10)}${value[10] === "a" ? "b" : "a"}${value.slice(11)}`;
  assert.equal((await client(altered)("GET", "/api/settings")).status, 401);
  assert.equal((await raw("/api/auth/logout", { method: "POST", headers: { cookie: s.cookie } })).status, 200);
  assert.equal((await client(s.cookie)("GET", "/api/settings")).status, 401, "a copied cookie dies with the sign-out");
});

await check("“Sign out everywhere else” and per-device sign-out", async () => {
  const one = await session(dana.email, dana.password, from(freshIp()));
  const two = await session(dana.email, dana.password, from(freshIp()));
  const three = await session(dana.email, dana.password, from(freshIp()));
  const r = await one("POST", "/api/auth/account", { action: "signout_others" });
  assert.equal(r.status, 200);
  assert.ok(r.data.count >= 2);
  assert.equal((await two("GET", "/api/settings")).status, 401);
  assert.equal((await three("GET", "/api/settings")).status, 401);
  assert.equal((await one("GET", "/api/settings")).status, 200);
  const self = await one("POST", "/api/auth/account", { action: "signout_session", id: 0 });
  assert.equal(self.status, 400, "this device signs out with Sign out");
  const someoneElses = await one("POST", "/api/auth/account", { action: "signout_session", id: 1 });
  assert.equal(someoneElses.status, 200);
  assert.equal((await admin("GET", "/api/settings")).status, 200, "can't end another person's session by number");
});

await check("“Keep me signed in” sets a 30-day cookie only when asked for and allowed", async () => {
  const login = (remember) => raw("/api/auth/login", {
    method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": freshIp() },
    body: JSON.stringify({ email: dana.email, password: dana.password, remember }),
  });
  const kept = (await login(true)).headers.get("set-cookie") || "";
  assert.match(kept, /Max-Age=2592000/i);
  assert.match(kept, /HttpOnly/i);
  assert.match(kept, /SameSite=lax/i);
  const short = (await login(false)).headers.get("set-cookie") || "";
  assert.ok(short && !/Max-Age|Expires/i.test(short), "ends when the browser closes");
  assert.equal((await admin("POST", "/api/settings", { security: { allowRemember: false } })).status, 200);
  try {
    const refused = (await login(true)).headers.get("set-cookie") || "";
    assert.ok(refused && !/Max-Age|Expires/i.test(refused), "the studio turned it off");
  } finally {
    await admin("POST", "/api/settings", { security: { allowRemember: true } });
  }
});

let keyB32, recovery;
await check("anyone can turn on two-step; then a password alone doesn't sign in, and other devices are signed out", async () => {
  const other = await session(dana.email, dana.password, from(freshIp()));
  const me = await session(dana.email, dana.password, from(freshIp()));
  const start = await me("POST", "/api/auth/account", { action: "2fa_start" });
  assert.equal(start.status, 200);
  assert.match(start.data.qr, /^data:image\/svg\+xml;base64,/);
  keyB32 = start.data.key.replace(/\s/g, "").toUpperCase();
  const wrong = await me("POST", "/api/auth/account", { action: "2fa_confirm", setup: start.data.setup, code: "000000" });
  assert.equal(wrong.status, 400);
  const ok = await me("POST", "/api/auth/account", { action: "2fa_confirm", setup: start.data.setup, code: totp(keyB32) });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  recovery = ok.data.recoveryCodes;
  assert.equal(recovery.length, 10);
  assert.ok(ok.data.signedOut >= 1);
  assert.equal((await other("GET", "/api/settings")).status, 401, "a device signed in before two-step is signed out");
  assert.equal((await me("GET", "/api/settings")).status, 200);
  const again = await me("POST", "/api/auth/account", { action: "2fa_confirm", setup: start.data.setup, code: totp(keyB32, Date.now() + 30e3) });
  assert.equal(again.status, 400, "a setup can't be replayed over a key that's on");
  const pwOnly = await signIn(dana.email, dana.password, from(freshIp()));
  assert.equal(pwOnly.status, 200);
  assert.equal(pwOnly.data.step, "code");
  assert.equal(pwOnly.cookie, null, "no session from the password alone");
});

await check("a recovery code signs in once, and only once", async () => {
  const first = await firstStep(dana.email, dana.password);
  const used = await step(first.data.ticket, { recovery: recovery[0].toUpperCase().replace("-", " ") });
  assert.equal(used.status, 200);
  assert.ok(used.cookie);
  const second = await firstStep(dana.email, dana.password);
  const reused = await step(second.data.ticket, { recovery: recovery[0] });
  assert.equal(reused.status, 400);
  assert.equal((await step(second.data.ticket, { recovery: recovery[1] })).status, 200);
  const tampered = second.data.ticket.replace(/^./, (c) => (c === "e" ? "f" : "e"));
  assert.equal((await step(tampered, { recovery: recovery[2] })).data.restart, true, "an altered ticket starts over");
});

await check("the code from an authenticator signs in, and the same code can't be used twice", async () => {
  const a = await firstStep(dana.email, dana.password);
  const b = await firstStep(dana.email, dana.password);
  assert.equal(a.data.step, "code");
  const code = totp(keyB32, Date.now() + 30e3); // newer than the one used to set it up
  const first = await step(a.data.ticket, { code });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.ok(first.cookie);
  const second = await step(b.data.ticket, { code });
  assert.equal(second.status, 400);
  assert.equal(second.data.reused, true, "told to wait for the next code");
});

await check("moving two-step to a new phone needs the password and a code (or a recovery code); the old phone stops working", async () => {
  const me = await session(dana.email, dana.password, { ...from(freshIp()), secret: keyB32 });
  const wrong = await me("POST", "/api/auth/account", { action: "2fa_move", password: dana.password, code: "000000" });
  assert.equal(wrong.status, 400);
  const noPw = await me("POST", "/api/auth/account", { action: "2fa_move", password: "not my password at all", recovery: recovery[3] });
  assert.equal(noPw.status, 400);
  const start = await me("POST", "/api/auth/account", { action: "2fa_move", password: dana.password, recovery: recovery[3] });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  const newKey = start.data.key.replace(/\s/g, "").toUpperCase();
  assert.notEqual(newKey, keyB32);
  const done = await me("POST", "/api/auth/account", { action: "2fa_confirm", setup: start.data.setup, code: totp(newKey) });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal(done.data.recoveryCodes.length, 10);
  const replay = await me("POST", "/api/auth/account", { action: "2fa_confirm", setup: start.data.setup, code: totp(newKey, Date.now() + 30e3) });
  assert.equal(replay.status, 400, "a move happens once");
  const old = await firstStep(dana.email, dana.password);
  assert.equal((await step(old.data.ticket, { code: totp(keyB32, Date.now() + 30e3) })).status, 400, "the old phone's codes stop working");
  assert.equal((await step(old.data.ticket, { recovery: recovery[4] })).status, 400, "and so do the old recovery codes");
  keyB32 = newKey;
  recovery = done.data.recoveryCodes;
  const fresh = await signIn(dana.email, dana.password, { ...from(freshIp()), secret: keyB32 });
  assert.equal(fresh.status, 200);
  assert.ok(fresh.cookie);
});

await check("the owner can reset someone's two-step after a lost phone; their sessions end", async () => {
  const s = await session(dana.email, dana.password, { ...from(freshIp()), secret: keyB32 });
  const r = await admin("PATCH", "/api/users", { id: dana.id, reset2fa: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await s("GET", "/api/settings")).status, 401);
  const next = await signIn(dana.email, dana.password, from(freshIp()));
  assert.equal(next.status, 200);
  assert.ok(next.cookie, "staff aren't required to use two-step by default, so it's a password again");
});

await check("when the studio requires two-step for everyone, staff set it up at their next sign-in", async () => {
  assert.equal((await admin("POST", "/api/settings", { security: { require2fa: "everyone" } })).status, 200);
  try {
    const s = await firstStep(dana.email, dana.password);
    assert.equal(s.data.step, "setup");
    assert.match(s.data.qr, /^data:image\/svg\+xml;base64,/);
    assert.equal(s.cookie, null);
    const full = await session(dana.email, dana.password, from(freshIp()));
    assert.ok(full.secret, "set up during sign-in");
    keyB32 = full.secret;
    const off = await full("POST", "/api/auth/account", { action: "2fa_disable", password: dana.password, code: totp(full.secret, Date.now() + 30e3) });
    assert.equal(off.status, 400, "can't be turned off while it's required");
  } finally {
    await admin("POST", "/api/settings", { security: { require2fa: "admins" } });
  }
});

await check("wrong codes pause sign-in for that person after six in 15 minutes, even with the right code", async () => {
  const s = await firstStep(dana.email, dana.password);
  assert.equal(s.data.step, "code");
  let n = 0;
  let last;
  do {
    last = await step(s.data.ticket, { code: String(100000 + n) });
    n++;
  } while (last.status === 400 && n < 10);
  assert.equal(last.status, 429);
  assert.ok(n <= 6, `paused after ${n} (earlier misses in this run count too)`);
  assert.equal(last.data.restart, true);
  const right = await step(s.data.ticket, { code: totp(keyB32, Date.now() + 30e3) });
  assert.equal(right.status, 429, "the right code waits too, so guessing can't continue");
});

let customerId;
const customerName = `Privacy Test ${tag}`;
await check("a customer's information downloads as one file, for admins only", async () => {
  const c = await admin("POST", "/api/customers", { name: customerName, phone: "905-555-0177", email: `pt-${tag}@example.com` });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  customerId = c.data.id;
  const o = await admin("POST", "/api/orders", {
    customer_id: customerId, customer_name: customerName, phone: "905-555-0177", email: `pt-${tag}@example.com`,
    delivery_date: "2027-03-01", address: "12 Lakeshore Rd, Mississauga", total: 180, items_desc: "Garden bouquet",
  });
  assert.equal(o.status, 200, JSON.stringify(o.data));
  const inv = await admin("POST", "/api/invoices", { fromOrder: o.data.id });
  assert.equal(inv.status, 200, JSON.stringify(inv.data));
  const staff = await session(rio.email, rio.password, from(freshIp()));
  assert.equal((await staff("GET", `/api/privacy/customers/${customerId}`)).status, 403);
  assert.equal((await staff("POST", `/api/privacy/customers/${customerId}`, { action: "erase", confirm: customerName })).status, 403);
  const z = await admin("GET", `/api/privacy/customers/${customerId}`, null, true);
  assert.equal(z.status, 200);
  assert.equal(z.headers.get("content-type"), "application/zip");
  assert.equal(z.buf.subarray(0, 2).toString(), "PK");
  const text = z.buf.toString("utf8");
  for (const f of ["READ ME.txt", "customer.csv", "orders.csv", "invoices.csv", "payments.csv"]) assert.ok(text.includes(f), f);
  assert.ok(text.includes(`pt-${tag}@example.com`) && text.includes("Lakeshore"));
  assert.ok(!/password_hash|totp_secret/.test(text));
});

await check("erasing a customer removes their personal details but keeps the money records", async () => {
  const wrong = await admin("POST", `/api/privacy/customers/${customerId}`, { action: "erase", confirm: "someone else" });
  assert.equal(wrong.status, 400);
  const r = await admin("POST", `/api/privacy/customers/${customerId}`, { action: "erase", confirm: customerName.toUpperCase() });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const z = await admin("GET", `/api/privacy/customers/${customerId}`, null, true);
  const text = z.buf.toString("utf8");
  assert.ok(!text.includes(customerName), "name gone");
  assert.ok(!text.includes(`pt-${tag}@example.com`), "email gone");
  assert.ok(!text.includes("905-555-0177") && !text.includes("Lakeshore"), "phone and address gone");
  assert.ok(text.includes(`Erased customer #${customerId}`));
  assert.ok(text.includes("180.00"), "the invoice amount is kept for tax records");
  assert.equal((await admin("POST", `/api/privacy/customers/${customerId}`, { action: "erase", confirm: "x" })).data.already, true);
});

await check("the privacy incident record: admins add and update, nobody deletes", async () => {
  const staff = await session(rio.email, rio.password, from(freshIp()));
  assert.equal((await staff("POST", "/api/privacy/incidents", { discovered_on: "2026-12-08", summary: "x" })).status, 403);
  assert.equal((await staff("GET", "/api/privacy/incidents")).status, 403);
  assert.equal((await admin("POST", "/api/privacy/incidents", { discovered_on: "2026-12-08" })).status, 400);
  const add = await admin("POST", "/api/privacy/incidents", {
    discovered_on: "2026-12-08", summary: `Order sheet left on the counter (${tag})`, information: "names and phone numbers",
    people_affected: "4", risk: "no", risk_reasoning: "Found by staff within the hour; no one else saw it.",
  });
  assert.equal(add.status, 200, JSON.stringify(add.data));
  const upd = await admin("PATCH", "/api/privacy/incidents", { id: add.data.id, discovered_on: "2026-12-08", summary: `Order sheet left on the counter (${tag})`, steps_taken: "Shredded; sheets now go in the drawer.", risk: "no" });
  assert.equal(upd.status, 200);
  const del = await admin("DELETE", "/api/privacy/incidents", { id: add.data.id });
  assert.equal(del.status, 405, "the record is kept (PIPEDA: at least 24 months)");
  const list = await admin("GET", "/api/privacy/incidents");
  assert.ok(list.data.incidents.some((i) => i.id === add.data.id && /drawer/.test(i.steps_taken)));
});

await check("the public order form slows down a flood from one address", async () => {
  const ip = freshIp();
  const send = (i) => raw("/api/public/orders", {
    method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify({ customer_name: `Flood ${tag} ${i}`, phone: `905-555-01${String(i).padStart(2, "0")}`, delivery_date: "2027-04-01", products: ["Bouquet"], quantity: "1", preferred_contact: "Text", fulfillment_type: "pickup", submission_key: `flood-${tag}-${i}` }),
  });
  for (let i = 0; i < 5; i++) assert.equal((await send(i)).status, 200, `order ${i + 1}`);
  assert.equal((await send(5)).status, 429);
});

await check("the daily job only answers Vercel's scheduler", async () => {
  assert.equal((await raw("/api/cron/daily")).status, 401);
  assert.equal((await raw("/api/cron/daily", { headers: { authorization: "Bearer guess" } })).status, 401);
});

console.log(`\n${passed} security checks passed`);
