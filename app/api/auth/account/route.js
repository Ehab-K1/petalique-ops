import { NextResponse } from "next/server";
import { db, getBusiness } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { clientInfo, unseal, sha256, randomToken } from "@/lib/security/crypto.js";
import { checkNewPassword, hashPassword, verifyPassword } from "@/lib/security/passwords.js";
import { endAllSessions } from "@/lib/security/sessions.js";
import { getSecurity, requires2fa } from "@/lib/security/policy.js";
import { makeTicket, readTicket } from "@/lib/security/tickets.js";
import { verifyTotp, newRecoveryCodes } from "@/lib/security/totp.js";
import {
  loadUser, recordAttempt, codeThrottled, newSetup, checkSecondFactor, enableTwoStep, recoveryHash, WINDOW_MIN,
} from "@/lib/security/login-flow.js";

/*
 * Your own account, for anyone signed in:
 *   password          { current, next }       change your password; your other devices are signed out
 *   signout_others                           end every session but this one
 *   signout_session   { id }                 end one of your sessions
 *   2fa_start                                a new authenticator key to scan
 *   2fa_confirm       { setup, code }        turn two-step on; returns recovery codes (shown once)
 *   2fa_recovery      { password }           replace your recovery codes
 *   2fa_disable       { password, code }     turn two-step off (not when the studio requires it)
 *   calendar_new                             a private calendar link (a new one replaces the old)
 *   calendar_off                             no calendar link
 */
const bad = (error, status = 400) => NextResponse.json({ error }, { status });

/* Misses on this page only: someone guessing at the sign-in form elsewhere mustn't stop the real,
   signed-in person from changing their password or two-step settings. */
async function passwordLocked(sql, userId) {
  const r = await sql`SELECT COUNT(*)::int AS n FROM auth_events
    WHERE user_id = ${userId} AND ok = false AND reason = 'wrong current password'
      AND created_at > now() - make_interval(mins => ${WINDOW_MIN})`;
  return (r[0]?.n || 0) >= 8;
}

const JUST_USED = "That code was just used to sign in. Wait for the next one in your app; they change every 30 seconds.";

/* names the authenticator key a move replaces, without revealing it */
const keyStamp = (sealed) => sha256(`key:${sealed || ""}`).slice(0, 16);

/* re-check the password before a sensitive change; a miss is recorded like a failed sign-in */
async function confirmPassword(sql, user, password, request) {
  if (await passwordLocked(sql, user.id)) {
    return bad(`Too many wrong passwords. Wait ${WINDOW_MIN} minutes, then try again.`, 429);
  }
  const row = await loadUser(sql, { id: user.id });
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    const { ip, ua } = clientInfo(request);
    await recordAttempt(sql, { userId: user.id, email: user.email, ok: false, reason: "wrong current password", ip, ua });
    return bad("Your current password isn't right.");
  }
  return row;
}

export async function POST(request) {
  const user = await getSessionUser();
  if (!user) return bad("Sign in again first.", 401);
  const b = await request.json().catch(() => ({}));
  const sql = await db();

  switch (b.action) {
    case "signout_others": {
      const n = await endAllSessions(sql, user.id, { exceptSid: user.sid, reason: "signed out by the person" });
      await logActivity(sql, user, "updated", "user", user.id, `signed out of their other devices (${n})`);
      return NextResponse.json({ ok: true, count: n });
    }
    case "signout_session": {
      const id = Number(b.id);
      if (!id || id === user.sid) return bad("Use Sign out to end the session on this device.");
      const r = await sql`UPDATE sessions SET revoked_at = now(), revoked_reason = 'signed out by the person'
        WHERE id = ${id} AND user_id = ${user.id} AND revoked_at IS NULL RETURNING id`;
      if (r.length) await logActivity(sql, user, "updated", "user", user.id, "signed out one of their devices");
      return NextResponse.json({ ok: true });
    }
    case "password": {
      const row = await confirmPassword(sql, user, b.current, request);
      if (row instanceof Response) return row;
      const next = String(b.next || "");
      const business = await getBusiness(sql);
      const problem = await checkNewPassword(next, { has2fa: user.has2fa, email: user.email, name: user.name, studio: business.name });
      if (problem) return bad(problem);
      if (await verifyPassword(next, row.password_hash)) return bad("That's the password you already have. Pick a new one.");
      const hash = await hashPassword(next);
      await sql`UPDATE users SET password_hash = ${hash}, must_change_password = false, password_changed_at = now() WHERE id = ${user.id}`;
      await endAllSessions(sql, user.id, { exceptSid: user.sid, reason: "password changed" });
      await logActivity(sql, user, "updated", "user", user.id, "changed their password");
      return NextResponse.json({ ok: true });
    }
    case "2fa_start": {
      if (user.has2fa) return bad("Two-step sign-in is already on.");
      const s = await newSetup(user.email);
      return NextResponse.json({ setup: makeTicket({ u: user.id, purpose: "2fa", pend: s.sealed }), qr: s.qr, key: s.key, uri: s.uri });
    }
    case "2fa_confirm": {
      const t = readTicket(b.setup);
      if (!t || Number(t.u) !== user.id || !["2fa", "2fa-move"].includes(t.purpose)) return bad("That setup expired. Start again.");
      if (t.purpose === "2fa" && user.has2fa) return bad("Two-step sign-in is already on.");
      if (t.purpose === "2fa-move") {
        // a move replaces the current key once: the ticket names the key it replaces
        const [k] = await sql`SELECT totp_secret FROM users WHERE id = ${user.id}`;
        if (!user.has2fa || keyStamp(k?.totp_secret) !== t.ks) return bad("That setup expired. Start again.");
      }
      if (await codeThrottled(sql, user.id)) return bad("Too many wrong codes. Wait 15 minutes, then try again.", 429);
      const secret = unseal("totp-pending", t.pend);
      const at = secret ? verifyTotp(secret, b.code) : null;
      if (at == null) {
        const { ip, ua } = clientInfo(request);
        await recordAttempt(sql, { userId: user.id, email: user.email, ok: false, reason: "wrong code", ip, ua });
        return bad("That code didn't match. Type the newest code the app shows.");
      }
      const codes = await enableTwoStep(sql, user.id, secret, at);
      const moved = t.purpose === "2fa-move";
      // other devices signed in before this: they sign in again with a code from the new key
      const ended = await endAllSessions(sql, user.id, { exceptSid: user.sid, reason: moved ? "two-step moved to a new phone" : "two-step sign-in turned on" });
      await logActivity(sql, user, "updated", "user", user.id, moved ? "moved two-step sign-in to a new phone" : "turned on two-step sign-in");
      return NextResponse.json({ ok: true, recoveryCodes: codes, signedOut: ended });
    }
    case "2fa_move": {
      if (!user.has2fa) return bad("Turn on two-step sign-in first.");
      const row = await confirmPassword(sql, user, b.password, request);
      if (row instanceof Response) return row;
      if (await codeThrottled(sql, user.id)) return bad("Too many wrong codes. Wait 15 minutes, then try again.", 429);
      const how = await checkSecondFactor(sql, row, { code: b.code, recovery: b.recovery });
      if (how === "reused") return bad(JUST_USED);
      if (!how) {
        const { ip, ua } = clientInfo(request);
        await recordAttempt(sql, { userId: user.id, email: user.email, ok: false, reason: "wrong code", ip, ua });
        return bad(b.recovery
          ? "That recovery code isn't right, or it has been used already."
          : "That code didn't match. Type the newest code from your app.");
      }
      const s = await newSetup(user.email);
      const ticket = makeTicket({ u: user.id, purpose: "2fa-move", pend: s.sealed, ks: keyStamp(row.totp_secret) });
      return NextResponse.json({ setup: ticket, qr: s.qr, key: s.key, uri: s.uri });
    }
    case "2fa_recovery": {
      if (!user.has2fa) return bad("Turn on two-step sign-in first.");
      const row = await confirmPassword(sql, user, b.password, request);
      if (row instanceof Response) return row;
      const codes = newRecoveryCodes();
      await sql`UPDATE users SET recovery_codes = ${JSON.stringify(codes.map(recoveryHash))} WHERE id = ${user.id}`;
      await logActivity(sql, user, "updated", "user", user.id, "made new recovery codes");
      return NextResponse.json({ ok: true, recoveryCodes: codes });
    }
    case "2fa_disable": {
      if (!user.has2fa) return NextResponse.json({ ok: true });
      const policy = await getSecurity(sql);
      if (requires2fa(user.role, policy)) return bad("The studio requires two-step sign-in for your role, so it can't be turned off.");
      const row = await confirmPassword(sql, user, b.password, request);
      if (row instanceof Response) return row;
      if (await codeThrottled(sql, user.id)) return bad("Too many wrong codes. Wait 15 minutes, then try again.", 429);
      const how = await checkSecondFactor(sql, row, { code: b.code });
      if (how === "reused") return bad(JUST_USED);
      if (!how) {
        const { ip, ua } = clientInfo(request);
        await recordAttempt(sql, { userId: user.id, email: user.email, ok: false, reason: "wrong code", ip, ua });
        return bad("That code didn't match. Type the newest code from your app.");
      }
      await sql`UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = 0, recovery_codes = '[]'::jsonb WHERE id = ${user.id}`;
      await logActivity(sql, user, "updated", "user", user.id, "turned off two-step sign-in");
      return NextResponse.json({ ok: true });
    }
    case "calendar_new": {
      if (!globalThis.__pfSchemaReady8) return bad("The app is updating. Try again in a minute.", 503);
      const token = randomToken(24);
      await sql`UPDATE users SET calendar_token = ${token} WHERE id = ${user.id}`;
      await logActivity(sql, user, "updated", "user", user.id, "made a new calendar link");
      return NextResponse.json({ ok: true, token });
    }
    case "calendar_off": {
      if (!globalThis.__pfSchemaReady8) return bad("The app is updating. Try again in a minute.", 503);
      await sql`UPDATE users SET calendar_token = NULL WHERE id = ${user.id}`;
      await logActivity(sql, user, "updated", "user", user.id, "turned off their calendar link");
      return NextResponse.json({ ok: true });
    }
    default:
      return bad("Unknown request.");
  }
}
