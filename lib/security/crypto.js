/*
 * Small crypto helpers shared by sign-in, sessions and two-step codes.
 * Everything is derived from SESSION_SECRET, which must be set in production:
 * without it the app refuses to sign anyone in rather than using a known key.
 */
import crypto from "crypto";

const DEV_SECRET = "dev-only-secret-not-for-production";

export function appSecret() {
  const s = process.env.SESSION_SECRET || "";
  if (s) return s;
  if (process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET is not set. Add it in Vercel → Settings → Environment Variables, then redeploy.");
  }
  return DEV_SECRET;
}

/* a key for one purpose, so a value signed for sessions can't be replayed as a ticket */
function keyFor(label) {
  return crypto.createHmac("sha256", appSecret()).update(`pf-key:${label}`).digest();
}

export function hmac(label, data) {
  return crypto.createHmac("sha256", keyFor(label)).update(String(data)).digest("base64url");
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  if (x.length !== y.length) return false;
  return crypto.timingSafeEqual(x, y);
}

export const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");

/* AES-256-GCM: iv.tag.ciphertext, base64url. For secrets kept in the database (two-step keys). */
export function seal(label, plaintext) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", keyFor(`seal:${label}`), iv);
  const ct = Buffer.concat([c.update(String(plaintext), "utf8"), c.final()]);
  return `${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${ct.toString("base64url")}`;
}

export function unseal(label, sealed) {
  try {
    const [iv, tag, ct] = String(sealed || "").split(".");
    if (!iv || !tag || !ct) return null;
    const d = crypto.createDecipheriv("aes-256-gcm", keyFor(`seal:${label}`), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/* The caller's network address and browser, as Vercel passes them on */
export function clientInfo(request) {
  const h = request.headers;
  const ip = (h.get("x-forwarded-for") || "").split(",")[0].trim() || h.get("x-real-ip") || "";
  return { ip: ip.slice(0, 64), ua: (h.get("user-agent") || "").slice(0, 300) };
}
