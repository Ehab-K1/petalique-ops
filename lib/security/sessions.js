/*
 * Sign-in sessions, kept on the server.
 *
 * The browser holds a random 256-bit token (plus a signature so the cheap
 * live-update check can reject forgeries without a database call). The database
 * keeps only a SHA-256 of the token, so a copy of the database can't be used to
 * sign in. Each session belongs to one device and can be ended on its own.
 *
 *   not "kept signed in": ends 12 hours after sign-in, or after 2 hours without use
 *   "kept signed in":     ends 30 days after sign-in, or after 7 days without use
 */
import { hmac, safeEqual, sha256, randomToken } from "./crypto.js";

export const SESSION_COOKIE = process.env.NODE_ENV === "production" ? "__Host-pf_session" : "pf_session";
export const LEGACY_COOKIES = ["pf_session"];

export const LIMITS = {
  short: { maxMs: 12 * 3600e3, idleMs: 2 * 3600e3 },
  remember: { maxMs: 30 * 86400e3, idleMs: 7 * 86400e3 },
};
const TOUCH_EVERY_MS = 5 * 60e3;

export function cookieOptions(remember) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    // a "short" session cookie also disappears when the browser closes
    ...(remember ? { maxAge: Math.floor(LIMITS.remember.maxMs / 1000) } : {}),
  };
}

const sign = (token) => hmac("session", token);

export function cookieValue(token) {
  return `${token}.${sign(token)}`;
}

/* token from a cookie, if the signature is ours (no database needed) */
export function tokenFromCookie(value) {
  const [token, sig] = String(value || "").split(".");
  if (!token || !sig || token.length < 40) return null;
  return safeEqual(sig, sign(token)) ? token : null;
}

export async function createSession(sql, userId, { remember = false, ip = "", ua = "" } = {}) {
  const token = randomToken(32);
  const lim = remember ? LIMITS.remember : LIMITS.short;
  const expires = new Date(Date.now() + lim.maxMs);
  await sql`INSERT INTO sessions (token_hash, user_id, expires_at, remember, ip, user_agent)
    VALUES (${sha256(token)}, ${userId}, ${expires.toISOString()}, ${!!remember}, ${ip}, ${ua})`;
  return { value: cookieValue(token), options: cookieOptions(remember) };
}

/* The signed-in person for a cookie, or null. Ends sessions that are expired or idle. */
export async function readSession(sql, value) {
  const token = tokenFromCookie(value);
  if (!token) return null;
  const rows = await sql`SELECT s.id AS sid, s.expires_at, s.last_seen_at, s.remember, s.revoked_at,
      u.id, u.email, u.name, u.role, COALESCE(u.active, true) AS active,
      (u.totp_enabled_at IS NOT NULL) AS has2fa,
      (SELECT value FROM settings WHERE key = 'permissions') AS app_perms
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ${sha256(token)}`;
  const r = rows[0];
  if (!r || r.revoked_at || !r.active) return null;
  const now = Date.now();
  const lim = r.remember ? LIMITS.remember : LIMITS.short;
  const last = new Date(r.last_seen_at).getTime();
  if (new Date(r.expires_at).getTime() <= now || now - last > lim.idleMs) {
    await sql`UPDATE sessions SET revoked_at = now(), revoked_reason = 'expired' WHERE id = ${r.sid} AND revoked_at IS NULL`;
    return null;
  }
  if (now - last > TOUCH_EVERY_MS) {
    await sql`UPDATE sessions SET last_seen_at = now() WHERE id = ${r.sid}`;
  }
  return r;
}

export async function endSession(sql, value, reason = "signed out") {
  const token = tokenFromCookie(value);
  if (!token) return;
  await sql`UPDATE sessions SET revoked_at = now(), revoked_reason = ${reason}
    WHERE token_hash = ${sha256(token)} AND revoked_at IS NULL`;
}

/* End every session a person has, optionally keeping one (the device asking). Returns how many ended. */
export async function endAllSessions(sql, userId, { exceptSid = null, reason = "signed out everywhere" } = {}) {
  const r = await sql`UPDATE sessions SET revoked_at = now(), revoked_reason = ${reason}
    WHERE user_id = ${userId} AND revoked_at IS NULL AND (${exceptSid}::int IS NULL OR id <> ${exceptSid})
    RETURNING id`;
  return r.length;
}

export async function listSessions(sql, userId) {
  return sql`SELECT id, created_at, last_seen_at, expires_at, remember, ip, user_agent
    FROM sessions WHERE user_id = ${userId} AND revoked_at IS NULL AND expires_at > now()
    ORDER BY last_seen_at DESC LIMIT 20`;
}
