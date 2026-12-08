/*
 * End-to-end checks for Team, Roles & permissions, the audit log and backups,
 * against a running server + database (local: see scripts/neon-local.mjs).
 *
 *   BASE=http://localhost:3000 ADMIN_EMAIL=... ADMIN_PASSWORD=... node scripts/e2e-admin.mjs
 *
 * Creates its own uniquely-named people and records. Never point it at production.
 */
import assert from "node:assert/strict";

const BASE = process.env.BASE || "http://localhost:3000";
if (/vercel\.app|petalique/i.test(BASE) && !process.env.I_KNOW_THIS_IS_NOT_PROD) {
  console.error("Refusing to run against what looks like production. Set BASE to a local or staging server.");
  process.exit(1);
}
const tag = Date.now().toString(36);
let passed = 0;

async function login(email, password) {
  return fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }),
  });
}

/* a signed-in client that keeps the newest cookie the server hands back */
async function session(email, password) {
  const res = await login(email, password);
  assert.equal(res.status, 200, `login ${email}`);
  let cookie = res.headers.get("set-cookie").split(";")[0];
  const call = async (method, path, body, raw = false) => {
    const r = await fetch(`${BASE}${path}`, {
      method, headers: { "content-type": "application/json", cookie }, body: body ? JSON.stringify(body) : undefined,
    });
    const fresh = r.headers.get("set-cookie");
    if (fresh && fresh.startsWith("pf_session=")) cookie = fresh.split(";")[0];
    if (raw) return { status: r.status, headers: r.headers, buf: Buffer.from(await r.arrayBuffer()) };
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data };
  };
  return call;
}

async function check(name, fn) {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
}

const admin = await session(process.env.ADMIN_EMAIL || "owner@petalique.com", process.env.ADMIN_PASSWORD || "PetaliqueAdmin1!");

const email = `team-${tag}@example.com`;
let staffId;
let staff;

await check("adding a person returns them, and they can sign in", async () => {
  const r = await admin("POST", "/api/users", { name: `Team ${tag}`, email, password: "StaffPass123!", role: "staff", commission_pct: 5 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  staffId = r.data.id;
  staff = await session(email, "StaffPass123!");
  const dup = await admin("POST", "/api/users", { name: "Again", email, password: "StaffPass123!" });
  assert.equal(dup.status, 409);
});

await check("switching off “Delete records” for staff blocks deletes on the server", async () => {
  const c = await admin("POST", "/api/customers", { name: `Delete me ${tag}`, phone: "905-555-0101" });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  const id = c.data.id;
  const off = await admin("POST", "/api/settings", { permissions: { staff: { "records.delete": false } } });
  assert.equal(off.status, 200);
  const refused = await staff("DELETE", "/api/customers", { id });
  assert.equal(refused.status, 403);
  const reset = await admin("POST", "/api/settings", { permissions: "defaults" });
  assert.equal(reset.status, 200);
  assert.equal(reset.data.permissions.staff["records.delete"], true);
  const allowed = await staff("DELETE", "/api/customers", { id });
  assert.equal(allowed.status, 200, JSON.stringify(allowed.data));
  const back = await admin("POST", "/api/trash", { entity: "customer", id, action: "restore" });
  assert.equal(back.status, 200);
});

await check("the audit log and its download stay closed to staff by default", async () => {
  const s = await staff("GET", "/api/audit/export");
  assert.equal(s.status, 403);
  const a = await admin("GET", `/api/audit/export?area=user&q=${encodeURIComponent(`Team ${tag}`)}`);
  assert.equal(a.status, 200);
  assert.ok(String(a.data).includes("When (Toronto)"));
  assert.ok(String(a.data).includes(`added Team ${tag}`), "the new person shows in the audit log");
});

await check("your own password: a wrong current one is refused, the right one keeps this device signed in", async () => {
  const wrong = await staff("POST", "/api/auth/account", { action: "password", current: "nope", next: "NewStaffPass1!" });
  assert.equal(wrong.status, 400);
  const ok = await staff("POST", "/api/auth/account", { action: "password", current: "StaffPass123!", next: "NewStaffPass1!" });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const still = await staff("GET", "/api/settings");
  assert.equal(still.status, 200, "this device stays signed in with the refreshed cookie");
  const old = await login(email, "StaffPass123!");
  assert.equal(old.status, 401);
});

await check("a new password from the owner signs the person out everywhere", async () => {
  const r = await admin("PATCH", "/api/users", { id: staffId, password: "OwnerSetPass9!" });
  assert.equal(r.status, 200);
  const gone = await staff("GET", "/api/settings");
  assert.equal(gone.status, 401);
  staff = await session(email, "OwnerSetPass9!");
});

await check("turning access off ends sessions and blocks sign-in; turning it on lets them back", async () => {
  const off = await admin("PATCH", "/api/users", { id: staffId, active: false });
  assert.equal(off.status, 200);
  assert.equal((await staff("GET", "/api/settings")).status, 401);
  assert.equal((await login(email, "OwnerSetPass9!")).status, 403);
  const on = await admin("PATCH", "/api/users", { id: staffId, active: true });
  assert.equal(on.status, 200);
  staff = await session(email, "OwnerSetPass9!");
});

await check("the studio can't lose its last admin, and commission stays a percentage", async () => {
  const me = await admin("GET", "/api/settings");
  assert.equal(me.status, 200);
  // find the admin's own id from the users list in the backup
  const team = await admin("GET", "/api/admin/backup?set=team", null, true);
  const ownRow = team.buf.toString("utf8").split(/\r?\n/).find((l) => l.includes(process.env.ADMIN_EMAIL || "owner@petalique.com"));
  const ownId = Number(ownRow.replace(/^﻿/, "").split(",")[0]);
  assert.equal((await admin("PATCH", "/api/users", { id: ownId, active: false })).status, 400);
  assert.equal((await admin("PATCH", "/api/users", { id: ownId, role: "staff" })).status, 400);
  assert.equal((await admin("PATCH", "/api/users", { id: staffId, commission_pct: 150 })).status, 400);
  assert.equal((await admin("PATCH", "/api/users", { id: staffId, commission_pct: 7.5 })).status, 200);
});

await check("the full backup is admin-only, a valid zip, and carries no password hashes", async () => {
  assert.equal((await staff("GET", "/api/admin/backup", null, true)).status, 403);
  const z = await admin("GET", "/api/admin/backup", null, true);
  assert.equal(z.status, 200);
  assert.equal(z.headers.get("content-type"), "application/zip");
  assert.equal(z.buf.readUInt32LE(0), 0x04034b50, "starts with a zip header");
  const eocd = z.buf.length - 22;
  assert.equal(z.buf.readUInt32LE(eocd), 0x06054b50, "ends with a zip directory");
  assert.ok(z.buf.readUInt16LE(eocd + 10) >= 15, "one file per dataset");
  const text = z.buf.toString("latin1");
  assert.ok(!text.includes("password_hash"), "no password column");
  assert.ok(!/\$2[aby]\$\d\d\$/.test(text), "no bcrypt hashes");
});

await check("signing everyone else out keeps the owner signed in", async () => {
  const r = await admin("PATCH", "/api/users", { signOutAll: true });
  assert.equal(r.status, 200);
  assert.ok(r.data.count >= 1);
  assert.equal((await staff("GET", "/api/settings")).status, 401);
  assert.equal((await admin("GET", "/api/settings")).status, 200);
});

console.log(`\n${passed} admin checks passed`);
