import { test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import {
  base32Encode, base32Decode, hotp, totp, stepAt, verifyTotp, otpauthUri, groupSecret,
  newTotpSecret, newRecoveryCodes, normalizeRecovery,
} from "../lib/security/totp.js";
import { seal, unseal, hmac, safeEqual, clientInfo } from "../lib/security/crypto.js";
import { makeTicket, readTicket, passwordStamp } from "../lib/security/tickets.js";
import { cookieValue, tokenFromCookie, cookieOptions, LIMITS } from "../lib/security/sessions.js";
import {
  passwordProblem, minLength, isStartingPassword, verifyPassword, needsRehash, MAX_LENGTH,
} from "../lib/security/passwords.js";
import { mergeSecurity, requires2fa, DEFAULT_SECURITY } from "../lib/security/policy.js";
import { pendingSteps, recoveryHash } from "../lib/security/login-flow.js";
import { mergePrivacy, DEFAULT_STORAGE } from "../lib/privacy.js";

const RFC_KEY = Buffer.from("12345678901234567890");

test("HOTP matches the RFC 4226 test values", () => {
  const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
  expected.forEach((code, counter) => assert.equal(hotp(RFC_KEY, counter), code));
});

test("TOTP matches the RFC 6238 SHA-1 test values", () => {
  const cases = [
    [59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"],
    [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"],
  ];
  for (const [seconds, code] of cases) assert.equal(hotp(RFC_KEY, Math.floor(seconds / 30), 8), code);
});

test("base32 round-trips and forgives spaces and lower case", () => {
  assert.equal(base32Encode(RFC_KEY), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.deepEqual(base32Decode("gezd gnbv gy3t qojq gezd gnbv gy3t qojq"), RFC_KEY);
  const s = newTotpSecret();
  assert.equal(base32Decode(s).length, 20, "160-bit keys");
  assert.equal(base32Encode(base32Decode(s)), s);
  assert.notEqual(newTotpSecret(), s);
});

test("a code works for its own 30 seconds and one step either side, and only once", () => {
  const secret = base32Encode(RFC_KEY);
  const ms = 1_800_000_000_000;
  const now = stepAt(ms);
  assert.equal(verifyTotp(secret, totp(secret, ms), { ms }), now);
  assert.equal(verifyTotp(secret, totp(secret, ms - 30_000), { ms }), now - 1, "a slow phone clock");
  assert.equal(verifyTotp(secret, totp(secret, ms + 30_000), { ms }), now + 1, "a fast phone clock");
  assert.equal(verifyTotp(secret, totp(secret, ms - 60_000), { ms }), null, "two steps old is too old");
  assert.equal(verifyTotp(secret, totp(secret, ms + 60_000), { ms }), null);
  assert.equal(verifyTotp(secret, totp(secret, ms), { ms, lastStep: now }), null, "a used code can't be replayed");
  assert.equal(verifyTotp(secret, totp(secret, ms - 30_000), { ms, lastStep: now }), null, "nor an older one");
  assert.equal(verifyTotp(secret, totp(secret, ms + 30_000), { ms, lastStep: now }), now + 1, "the next one is fine");
  assert.equal(verifyTotp(secret, "123 456".replace(/./g, "x"), { ms }), null);
  assert.equal(verifyTotp(secret, "12345", { ms }), null);
  assert.equal(verifyTotp(secret, "", { ms }), null);
  assert.equal(verifyTotp("not base32 !!", "123456", { ms }), null);
  const spaced = totp(secret, ms).replace(/(...)/, "$1 ");
  assert.equal(verifyTotp(secret, spaced, { ms }), now, "a space in the middle is ignored");
});

test("the authenticator link and the typed key", () => {
  const uri = otpauthUri("JBSWY3DPEHPK3PXP", "owner@studio.ca", "Pétalique Flora");
  assert.ok(uri.startsWith("otpauth://totp/P%C3%A9talique%20Flora%3Aowner%40studio.ca?secret=JBSWY3DPEHPK3PXP&"));
  assert.ok(uri.includes("issuer=P%C3%A9talique%20Flora") && uri.includes("digits=6") && uri.includes("period=30"));
  assert.equal(groupSecret("JBSWY3DPEHPK3PXP"), "jbsw y3dp ehpk 3pxp");
});

test("recovery codes are unique, readable, and matched however they're typed", () => {
  const codes = newRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  for (const c of codes) assert.match(c, /^[a-hj-km-np-z2-9]{4}-[a-hj-km-np-z2-9]{4}$/, "no 0/o, 1/l/i look-alikes");
  assert.equal(recoveryHash("K7WD 3MFA"), recoveryHash("k7wd-3mfa"));
  assert.notEqual(recoveryHash("k7wd-3mfa"), recoveryHash("k7wd-3mfb"));
  assert.equal(normalizeRecovery(" k7wd—3mfa "), "k7wd3mfa");
});

test("sealed values open only with the same purpose and untouched", () => {
  const sealed = seal("totp", "JBSWY3DPEHPK3PXP");
  assert.notEqual(sealed, seal("totp", "JBSWY3DPEHPK3PXP"), "a fresh IV each time");
  assert.ok(!sealed.includes("JBSWY3DP"));
  assert.equal(unseal("totp", sealed), "JBSWY3DPEHPK3PXP");
  assert.equal(unseal("totp-pending", sealed), null, "keys are separate per purpose");
  const [iv, tag, ct] = sealed.split(".");
  const flipped = ct.slice(0, -2) + (ct.at(-2) === "A" ? "B" : "A") + ct.at(-1);
  assert.equal(unseal("totp", [iv, tag, flipped].join(".")), null, "tampering is detected");
  assert.equal(unseal("totp", "garbage"), null);
  assert.equal(unseal("totp", null), null);
});

test("hmac keys are per purpose and comparisons are exact", () => {
  assert.notEqual(hmac("ticket", "x"), hmac("session", "x"));
  assert.equal(safeEqual("abc", "abc"), true);
  assert.equal(safeEqual("abc", "abd"), false);
  assert.equal(safeEqual("abc", "abcd"), false);
});

test("sign-in tickets: signed, short-lived, and tied to the password", () => {
  const t = makeTicket({ u: 7, pw: passwordStamp("$2a$12$hash"), done: [] });
  assert.deepEqual({ ...readTicket(t), exp: 0 }, { u: 7, pw: passwordStamp("$2a$12$hash"), done: [], exp: 0 });
  const [body, sig] = t.split(".");
  const forged = Buffer.from(JSON.stringify({ u: 1, pw: "x", done: ["code"], exp: Date.now() + 60e3 })).toString("base64url");
  assert.equal(readTicket(`${forged}.${sig}`), null, "can't change who or what's done");
  assert.equal(readTicket(`${body}.${sig.slice(0, -1)}x`), null);
  assert.equal(readTicket(makeTicket({ u: 7 }, -1)), null, "expired");
  assert.equal(readTicket(""), null);
  assert.notEqual(passwordStamp("$2a$12$one"), passwordStamp("$2a$12$two"), "a new password voids tickets in flight");
});

test("session cookies: only our signature, only a full-length token", () => {
  const token = "a".repeat(43);
  const v = cookieValue(token);
  assert.equal(tokenFromCookie(v), token);
  assert.equal(tokenFromCookie(`${"b".repeat(43)}.${v.split(".")[1]}`), null, "swapping the token breaks the signature");
  assert.equal(tokenFromCookie(`${token}.`), null);
  assert.equal(tokenFromCookie(cookieValue("short")), null);
  assert.equal(tokenFromCookie("1.abc"), null, "old-style cookies don't work");
  assert.equal(tokenFromCookie(undefined), null);
  const o = cookieOptions(false);
  assert.equal(o.httpOnly, true);
  assert.equal(o.sameSite, "lax");
  assert.equal(o.path, "/");
  assert.equal(o.maxAge, undefined, "short sign-ins end when the browser closes");
  assert.equal(cookieOptions(true).maxAge, LIMITS.remember.maxMs / 1000);
  assert.ok(LIMITS.short.idleMs <= 2 * 3600e3 && LIMITS.short.maxMs <= 12 * 3600e3);
});

test("password rules follow NIST 800-63B: length first, no composition rules, block the guessable", () => {
  const ctx = { email: "dana@petalique.ca", name: "Dana Fiore", studio: "Pétalique Flora" };
  assert.equal(minLength(false), 8);
  assert.equal(minLength(true), 8);
  assert.match(passwordProblem("Tr0ub4d", ctx), /at least 8/, "seven characters is too short");
  assert.equal(passwordProblem("Tr0ub4d&", ctx), null, "eight characters is enough, with or without two-step");
  assert.equal(passwordProblem("Tr0ub4dor&3x", { ...ctx, has2fa: true }), null, "8+ with two-step is fine");
  assert.equal(passwordProblem("copper vase on the north window", ctx), null, "a phrase, no symbols needed");
  assert.equal(passwordProblem("lowercaseonlybutlong", ctx), null);
  assert.match(passwordProblem("correcthorsebatterystaple", ctx), /most common/);
  assert.match(passwordProblem("aaaaaaaaaaaaaaaa", ctx), /pattern/);
  assert.match(passwordProblem("abcdefghijklmnop", ctx), /pattern/);
  assert.match(passwordProblem("905 555 0123 4567", ctx), /only numbers/);
  assert.match(passwordProblem("Password!2026!2026", ctx), /common word/);
  assert.match(passwordProblem("petaliqueflora!!2026", ctx), /common word|studio/);
  assert.match(passwordProblem("DanaFiore2026!!!!", ctx), /name, your email/);
  assert.equal(passwordProblem("dana's peonies outlast every winter", ctx), null, "a name inside a real phrase is fine");
  assert.match(passwordProblem("x".repeat(MAX_LENGTH + 1) + "yz", ctx), /under 128/);
  assert.match(passwordProblem("", ctx), /at least 8/);
});

test("the starting password is recognised so it has to be changed", () => {
  assert.equal(isStartingPassword("PetaliqueAdmin1!"), true);
  assert.equal(isStartingPassword("copper vase on the north window"), false);
});

test("password hashes: bcrypt cost 12, old hashes upgraded, unknown emails still take the time", async () => {
  const old = await bcrypt.hash("copper vase on the north window", 10);
  assert.equal(needsRehash(old), true);
  assert.equal(needsRehash("not a hash"), true);
  assert.equal(await verifyPassword("copper vase on the north window", old), true);
  assert.equal(await verifyPassword("wrong", old), false);
  const t0 = Date.now();
  assert.equal(await verifyPassword("anything", null), false);
  assert.equal(await verifyPassword("anything", null), false);
  const second = Date.now() - t0;
  assert.ok(second > 20, `a missing account still runs bcrypt (${second} ms)`);
});

test("sign-in rules: defaults, junk ignored, who needs two-step", () => {
  assert.deepEqual(mergeSecurity(null), DEFAULT_SECURITY);
  assert.deepEqual(mergeSecurity({ require2fa: "nobody?", allowRemember: "yes" }), { require2fa: "admins", allowRemember: true });
  assert.deepEqual(mergeSecurity({ require2fa: "everyone", allowRemember: false }), { require2fa: "everyone", allowRemember: false });
  const who = (p) => ["admin", "manager", "staff"].filter((r) => requires2fa(r, { require2fa: p }));
  assert.deepEqual(who("none"), []);
  assert.deepEqual(who("admins"), ["admin"]);
  assert.deepEqual(who("managers"), ["admin", "manager"]);
  assert.deepEqual(who("everyone"), ["admin", "manager", "staff"]);
  assert.equal(requires2fa("admin", undefined), true, "admins by default");
});

test("sign-in steps: a code, or setting one up, then a new password when needed", () => {
  const admins = { require2fa: "admins" };
  const staff = { role: "staff", totp_enabled_at: null, must_change_password: false };
  const admin = { role: "admin", totp_enabled_at: null, must_change_password: false };
  const admin2fa = { ...admin, totp_enabled_at: "2026-12-01" };
  assert.deepEqual(pendingSteps(staff, admins), []);
  assert.deepEqual(pendingSteps({ ...staff, must_change_password: true }, admins), ["password"]);
  assert.deepEqual(pendingSteps(admin, admins), ["setup"]);
  assert.deepEqual(pendingSteps(admin, admins, { starting: true }), ["setup", "password"]);
  assert.deepEqual(pendingSteps(admin, admins, { starting: true, done: ["setup"] }), ["password"], "setting up proves the code; no second code");
  assert.deepEqual(pendingSteps(admin2fa, admins, { done: ["setup"] }), [], "after setup the person now has two-step on");
  assert.deepEqual(pendingSteps(admin2fa, admins), ["code"]);
  assert.deepEqual(pendingSteps(admin2fa, admins, { done: ["code"] }), []);
  assert.deepEqual(pendingSteps({ ...staff, totp_enabled_at: "x" }, { require2fa: "none" }), ["code"], "on is on, even if not required");
  assert.deepEqual(pendingSteps(admin2fa, admins, { done: ["password"] }), ["code"], "a stale ticket can't skip the code");
});

test("privacy details: trimmed, capped, storage note never blank", () => {
  const p = mergePrivacy({ contactName: "  Ehab  ", contactEmail: "hello@petalique.ca", storage: "   ", updatedOn: "not a date" });
  assert.equal(p.contactName, "Ehab");
  assert.equal(p.storage, DEFAULT_STORAGE);
  assert.equal(p.updatedOn, "");
  assert.equal(mergePrivacy({ contactName: "x".repeat(500) }).contactName.length, 120);
  assert.equal(mergePrivacy({ updatedOn: "2026-12-08" }).updatedOn, "2026-12-08");
  assert.deepEqual(mergePrivacy("junk"), { contactName: "", contactEmail: "", storage: DEFAULT_STORAGE, updatedOn: "" });
});

test("the caller's address comes from the first forwarded hop", () => {
  const req = (h) => ({ headers: new Headers(h) });
  assert.deepEqual(clientInfo(req({ "x-forwarded-for": "203.0.113.9, 10.0.0.1", "user-agent": "UA" })), { ip: "203.0.113.9", ua: "UA" });
  assert.equal(clientInfo(req({ "x-real-ip": "198.51.100.4" })).ip, "198.51.100.4");
  assert.equal(clientInfo(req({ "user-agent": "x".repeat(900) })).ua.length, 300);
  assert.equal(clientInfo(req({})).ip, "");
});
