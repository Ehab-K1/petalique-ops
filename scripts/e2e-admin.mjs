/*
 * End-to-end checks for Team, Roles & permissions, the audit log and backups,
 * against a running server + database (local: see scripts/neon-local.mjs).
 *
 *   BASE=http://localhost:3000 ADMIN_EMAIL=... ADMIN_PASSWORD=... ADMIN_TOTP=... node scripts/e2e-admin.mjs
 *
 * Creates its own uniquely-named people and records. Never point it at production.
 */
import assert from "node:assert/strict";
import { refuseProduction, signIn, session, owner } from "./e2e-helpers.mjs";

refuseProduction();
const tag = Date.now().toString(36);
let passed = 0;

async function check(name, fn) {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
}

const admin = await owner();
const TEMP = `temporary ${tag} starting words`;
const CHOSEN = `${tag} likes ranunculus in april`;

const email = `team-${tag}@example.com`;
let staffId;
let staff;

await check("a new person signs in with a temporary password and must choose their own", async () => {
  const r = await admin("POST", "/api/users", { name: `Team ${tag}`, email, password: TEMP, role: "staff", commission_pct: 5 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  staffId = r.data.id;
  const first = await signIn(email, TEMP);
  assert.equal(first.data.step, "password", "asked to choose a password first");
  assert.equal(first.cookie, null, "no session until they do");
  staff = await session(email, TEMP, { newPassword: CHOSEN });
  const dup = await admin("POST", "/api/users", { name: "Again", email, password: TEMP });
  assert.equal(dup.status, 409);
  const weak = await admin("POST", "/api/users", { name: `Weak ${tag}`, email: `weak-${tag}@example.com`, password: "Summer2026!" });
  assert.equal(weak.status, 400, "short or common temporary passwords are refused");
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
  const wrong = await staff("POST", "/api/auth/account", { action: "password", current: "nope", next: `${tag} second garden phrase here` });
  assert.equal(wrong.status, 400);
  const short = await staff("POST", "/api/auth/account", { action: "password", current: CHOSEN, next: "tooshort" });
  assert.equal(short.status, 400, "the length rule applies");
  const ok = await staff("POST", "/api/auth/account", { action: "password", current: CHOSEN, next: `${tag} second garden phrase here` });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const still = await staff("GET", "/api/settings");
  assert.equal(still.status, 200, "this device stays signed in");
  const old = await signIn(email, CHOSEN);
  assert.equal(old.status, 401);
});

await check("a temporary password from the owner signs the person out everywhere", async () => {
  const r = await admin("PATCH", "/api/users", { id: staffId, password: `${TEMP} again` });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const gone = await staff("GET", "/api/settings");
  assert.equal(gone.status, 401);
  staff = await session(email, `${TEMP} again`, { newPassword: `${tag} third garden phrase here` });
});

await check("turning access off ends sessions and blocks sign-in; turning it on lets them back", async () => {
  const off = await admin("PATCH", "/api/users", { id: staffId, active: false });
  assert.equal(off.status, 200);
  assert.equal((await staff("GET", "/api/settings")).status, 401);
  assert.equal((await signIn(email, `${tag} third garden phrase here`)).status, 403);
  const on = await admin("PATCH", "/api/users", { id: staffId, active: true });
  assert.equal(on.status, 200);
  staff = await session(email, `${tag} third garden phrase here`);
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
