/*
 * Two-step sign-in codes (TOTP, RFC 6238): the 6-digit codes from Google
 * Authenticator, 1Password, Apple Passwords, Microsoft Authenticator and the like.
 * 30-second steps, SHA-1, one step of drift allowed either side, and a code
 * can't be used twice.
 */
import crypto from "crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const STEP_SECONDS = 30;

export function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = String(str || "").toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error("not base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const newTotpSecret = () => base32Encode(crypto.randomBytes(20));

export function hotp(secretBuf, counter, digits = 6) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", secretBuf).update(msg).digest();
  const off = h[h.length - 1] & 15;
  const bin = ((h[off] & 127) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** digits).padStart(digits, "0");
}

export const stepAt = (ms = Date.now()) => Math.floor(ms / 1000 / STEP_SECONDS);

export function totp(secretBase32, ms = Date.now()) {
  return hotp(base32Decode(secretBase32), stepAt(ms));
}

/* The time step a code belongs to, or null. Steps at or before `lastStep` are refused (no replays). */
export function verifyTotp(secretBase32, code, { lastStep = 0, ms = Date.now(), window = 1 } = {}) {
  const c = String(code || "").replace(/\D/g, "");
  if (c.length !== 6) return null;
  let key;
  try { key = base32Decode(secretBase32); } catch { return null; }
  const now = stepAt(ms);
  for (let d = -window; d <= window; d++) {
    const step = now + d;
    if (step <= Number(lastStep || 0)) continue;
    const expected = hotp(key, step);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c))) return step;
  }
  return null;
}

export function otpauthUri(secretBase32, account, issuer) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${STEP_SECONDS}`;
}

/* "jbsw y3dp ehpk 3pxp" — easier to type into an app by hand */
export const groupSecret = (s) => String(s).toLowerCase().replace(/(.{4})/g, "$1 ").trim();

/* Ten single-use recovery codes like "k7wd-3mfa"; only their hashes are stored */
export function newRecoveryCodes(n = 10) {
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";
  const codes = [];
  while (codes.length < n) {
    const s = Array.from({ length: 8 }, () => abc[crypto.randomInt(abc.length)]).join("");
    const code = `${s.slice(0, 4)}-${s.slice(4)}`;
    if (!codes.includes(code)) codes.push(code);
  }
  return codes;
}

export const normalizeRecovery = (code) => String(code || "").toLowerCase().replace(/[^a-z0-9]/g, "");
