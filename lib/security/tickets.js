/*
 * Short-lived, signed tickets that carry a sign-in between its steps
 * (password → two-step code → choose a password) without creating a session
 * until every step is done. A ticket is bound to the person's current password,
 * so changing the password voids any ticket in flight.
 */
import { hmac, safeEqual, sha256 } from "./crypto.js";

const TTL_MS = 10 * 60e3;

export const passwordStamp = (hash) => sha256(`stamp:${hash || ""}`).slice(0, 16);

export function makeTicket(payload, ttlMs = TTL_MS) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + ttlMs })).toString("base64url");
  return `${body}.${hmac("ticket", body)}`;
}

export function readTicket(ticket) {
  const [body, sig] = String(ticket || "").split(".");
  if (!body || !sig || !safeEqual(sig, hmac("ticket", body))) return null;
  try {
    const t = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!t || typeof t !== "object" || !(t.exp > Date.now())) return null;
    return t;
  } catch {
    return null;
  }
}
