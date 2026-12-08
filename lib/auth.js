import crypto from "crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "./db";
import { permsFor } from "./app-perms";

export const SESSION_COOKIE = "pf_session";
const secret = () => process.env.SESSION_SECRET || "dev-secret-change-me";

function sign(payload) {
  return crypto.createHmac("sha256", secret()).update(payload).digest("hex");
}

/* Session cookie: "<userId>.<exp>.<sig>" (epoch 0) or "<userId>.<epoch>.<exp>.<sig>".
   Bumping a user's session_epoch signs them out on every device. */
export function makeSessionValue(userId, days = 30, epoch = 0) {
  const exp = Date.now() + days * 86400000;
  const payload = epoch ? `${userId}.${epoch}.${exp}` : `${userId}.${exp}`;
  return `${payload}.${sign(payload)}`;
}

export function parseSession(value) {
  if (!value) return null;
  const parts = String(value).split(".");
  if (parts.length !== 3 && parts.length !== 4) return null;
  const sig = parts[parts.length - 1];
  const payload = parts.slice(0, -1).join(".");
  const expected = sign(payload);
  if (sig.length !== expected.length) return null;
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  } catch {
    return null;
  }
  const id = Number(parts[0]);
  const epoch = parts.length === 4 ? Number(parts[1]) : 0;
  const exp = Number(parts[parts.length - 2]);
  if (!Number.isFinite(exp) || exp < Date.now()) return null;
  if (!Number.isFinite(id) || !Number.isFinite(epoch)) return null;
  return { id, epoch };
}

export function parseSessionValue(value) {
  return parseSession(value)?.id ?? null;
}

export async function getSessionUser() {
  const store = await cookies();
  const s = parseSession(store.get(SESSION_COOKIE)?.value);
  if (!s) return null;
  const sql = await db();
  let rows;
  try {
    // the role's switches (Settings → Roles & permissions) come back in the same round trip
    rows = await sql`SELECT id, email, name, role, active, session_epoch,
        (SELECT value FROM settings WHERE key = 'permissions') AS app_perms
      FROM users WHERE id = ${s.id}`;
  } catch (err) {
    // v5 columns not there yet (migration still pending) — fall back to the basics
    if (err?.code !== "42703") throw err;
    rows = await sql`SELECT id, email, name, role FROM users WHERE id = ${s.id}`;
  }
  const u = rows[0];
  if (!u) return null;
  if (u.active === false) return null;
  if (u.session_epoch != null && Number(u.session_epoch) !== s.epoch) return null;
  return { id: u.id, email: u.email, name: u.name, role: u.role, perms: permsFor(u.role, u.app_perms) };
}

export async function requireUser() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  return user;
}
