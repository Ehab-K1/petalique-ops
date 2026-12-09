/*
 * Signing in, step by step:
 *   1. email + password
 *   2. the 6-digit code from an authenticator app (or a recovery code), if two-step is on
 *      — or setting two-step up, if the studio requires it and it isn't on yet
 *   3. choosing a new password, if the current one is temporary or the setup default
 * A session is only created once every step is done. Between steps the browser
 * holds a signed ticket (lib/security/tickets.js) that expires in 10 minutes.
 */
import QRCode from "qrcode";
import { BRAND } from "../brand.js";
import { seal, unseal, sha256 } from "./crypto.js";
import { makeTicket, readTicket, passwordStamp } from "./tickets.js";
import { newTotpSecret, verifyTotp, otpauthUri, groupSecret, newRecoveryCodes, normalizeRecovery } from "./totp.js";
import { requires2fa } from "./policy.js";
import { createSession } from "./sessions.js";

export const WINDOW_MIN = 15;
export const LIMITS = {
  perIp: 40, // failed attempts from one network, any email
  perEmailIp: 8, // failed attempts for one email from one network
  perEmail: 40, // failed attempts for one email from anywhere (a spread-out attack)
  codes: 6, // wrong two-step codes for one person
};

export const recoveryHash = (code) => sha256(`recovery:${normalizeRecovery(code)}`);

export async function loadUser(sql, { email, id }) {
  const rows = email
    ? await sql`SELECT id, email, name, role, password_hash, COALESCE(active, true) AS active, totp_secret,
          totp_enabled_at, totp_last_step, recovery_codes, must_change_password
        FROM users WHERE email = ${email}`
    : await sql`SELECT id, email, name, role, password_hash, COALESCE(active, true) AS active, totp_secret,
          totp_enabled_at, totp_last_step, recovery_codes, must_change_password
        FROM users WHERE id = ${id}`;
  return rows[0] || null;
}

export async function recordAttempt(sql, { userId = null, email = "", ok, reason = "", ip = "", ua = "" }) {
  try {
    await sql`INSERT INTO auth_events (user_id, email, ok, reason, ip, user_agent)
      VALUES (${userId}, ${email}, ${ok}, ${reason}, ${ip}, ${ua})`;
  } catch { /* the log must never stop a sign-in */ }
}

/* Which limit, if any, this attempt has hit. Counts failures in the last 15 minutes. */
export async function throttled(sql, { email, ip }) {
  const [c] = await sql`SELECT
      COUNT(*) FILTER (WHERE ip = ${ip})::int AS per_ip,
      COUNT(*) FILTER (WHERE email = ${email} AND ip = ${ip})::int AS per_email_ip,
      COUNT(*) FILTER (WHERE email = ${email})::int AS per_email
    FROM auth_events
    WHERE ok = false AND reason <> 'throttled' AND created_at > now() - make_interval(mins => ${WINDOW_MIN})
      AND (ip = ${ip} OR email = ${email})`;
  if (ip && c.per_ip >= LIMITS.perIp) return "Too many sign-in attempts from this network. Wait 15 minutes, then try again.";
  if (c.per_email_ip >= LIMITS.perEmailIp || c.per_email >= LIMITS.perEmail) {
    return "Too many attempts for this email. Wait 15 minutes, then try again.";
  }
  return null;
}

export async function codeThrottled(sql, userId) {
  const [c] = await sql`SELECT COUNT(*)::int AS n FROM auth_events
    WHERE user_id = ${userId} AND ok = false AND reason = 'wrong code'
      AND created_at > now() - make_interval(mins => ${WINDOW_MIN})`;
  return c.n >= LIMITS.codes;
}

/* What's left to do before this person can be signed in */
export function pendingSteps(user, policy, { starting = false, done = [] } = {}) {
  const steps = [];
  // setting up two-step ends with typing a code from the new key, so it proves the second factor too
  const proved = done.includes("code") || done.includes("setup");
  if (!proved) {
    if (user.totp_enabled_at) steps.push("code");
    else if (requires2fa(user.role, policy)) steps.push("setup");
  }
  if ((user.must_change_password || starting) && !done.includes("password")) steps.push("password");
  return steps;
}

export async function qrFor(uri) {
  const svg = await QRCode.toString(uri, { type: "svg", margin: 1, color: { dark: "#2b1d1a", light: "#ffffff" } });
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

export const issuer = () => `${BRAND.name} ${BRAND.sub}`.trim() || "Studio";

/* A fresh authenticator key with everything the setup screen shows */
export async function newSetup(email) {
  const secret = newTotpSecret();
  const uri = otpauthUri(secret, email, issuer());
  return { secret, sealed: seal("totp-pending", secret), qr: await qrFor(uri), key: groupSecret(secret), uri };
}

/* The response for the next step (with a new ticket), or null when nothing is left */
export async function nextStepResponse(user, policy, t) {
  const steps = pendingSteps(user, policy, { starting: !!t.st, done: t.done || [] });
  if (!steps.length) return null;
  const step = steps[0];
  const base = { u: user.id, pw: passwordStamp(user.password_hash), done: t.done || [], st: t.st ? 1 : 0, r: t.r ? 1 : 0 };
  if (step === "setup") {
    const s = await newSetup(user.email);
    return {
      step,
      ticket: makeTicket({ ...base, pend: s.sealed }),
      qr: s.qr,
      key: s.key,
      uri: s.uri,
      reason: `${policy.require2fa === "everyone" ? "Everyone at the studio signs" : user.role === "admin" ? "Admins sign" : "Managers sign"} in with a password and a code from their phone.`,
    };
  }
  return {
    step,
    ticket: makeTicket(base),
    ...(step === "password" ? { minLength: user.totp_enabled_at || (t.done || []).includes("setup") ? 8 : 15, temporary: !t.st } : {}),
  };
}

export function readLoginTicket(ticket) {
  const t = readTicket(ticket);
  if (!t || !Number.isFinite(Number(t.u))) return null;
  return t;
}

/* Turn on two-step for a person from a confirmed key; returns the recovery codes to show once */
export async function enableTwoStep(sql, userId, secret, step) {
  const codes = newRecoveryCodes();
  await sql`UPDATE users SET totp_secret = ${seal("totp", secret)}, totp_enabled_at = now(), totp_last_step = ${step},
      recovery_codes = ${JSON.stringify(codes.map(recoveryHash))}
    WHERE id = ${userId}`;
  return codes;
}

/* Check a code against a person's authenticator (or one of their recovery codes).
   Returns "code" | "recovery" | "reused" | null, and records the step so a code can't be reused. */
export async function checkSecondFactor(sql, user, { code, recovery }) {
  if (recovery) {
    const h = recoveryHash(recovery);
    if (!normalizeRecovery(recovery)) return null;
    // remove the code in the same statement that checks it, so two tabs can't both use it
    const r = await sql`UPDATE users SET recovery_codes = recovery_codes - ${h}::text
      WHERE id = ${user.id} AND recovery_codes @> jsonb_build_array(${h}::text) RETURNING id`;
    return r.length ? "recovery" : null;
  }
  const secret = unseal("totp", user.totp_secret);
  if (!secret) return null;
  const step = verifyTotp(secret, code, { lastStep: user.totp_last_step });
  if (step == null) {
    // a real code that was already used (two sign-ins in the same 30 seconds) isn't a guess
    return verifyTotp(secret, code, { lastStep: 0 }) != null ? "reused" : null;
  }
  // only one sign-in can claim a given code
  const r = await sql`UPDATE users SET totp_last_step = ${step} WHERE id = ${user.id} AND totp_last_step < ${step} RETURNING id`;
  return r.length ? "code" : null;
}

export const pendingSecret = (t) => unseal("totp-pending", t.pend);

/* Everything is done: open a session for this device */
export async function finishSignIn(sql, user, { remember, ip, ua, reason = "" }) {
  const session = await createSession(sql, user.id, { remember, ip, ua });
  await recordAttempt(sql, { userId: user.id, email: user.email, ok: true, reason, ip, ua });
  await sql`UPDATE users SET last_login_at = now() WHERE id = ${user.id}`;
  return session;
}
