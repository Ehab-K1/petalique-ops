import { NextResponse } from "next/server";
import { db, getBusiness } from "@/lib/db";
import { SESSION_COOKIE } from "@/lib/auth";
import { clientInfo } from "@/lib/security/crypto.js";
import { checkNewPassword, hashPassword, verifyPassword } from "@/lib/security/passwords.js";
import { getSecurity } from "@/lib/security/policy.js";
import { verifyTotp } from "@/lib/security/totp.js";
import { passwordStamp } from "@/lib/security/tickets.js";
import {
  loadUser, recordAttempt, codeThrottled, pendingSteps, nextStepResponse, readLoginTicket,
  checkSecondFactor, pendingSecret, enableTwoStep, finishSignIn,
} from "@/lib/security/login-flow.js";
import { logActivity } from "@/lib/activity";

const START_AGAIN = "This sign-in took too long or was interrupted. Start again with your email and password.";
const bad = (error, status = 400, extra = {}) => NextResponse.json({ error, ...extra }, { status });

/* Steps 2 and 3 of signing in: the two-step code (or setting it up), then a new password if needed. */
export async function POST(request) {
  try {
    const b = await request.json().catch(() => ({}));
    const t = readLoginTicket(b.ticket);
    if (!t) return bad(START_AGAIN, 400, { restart: true });
    const { ip, ua } = clientInfo(request);
    const sql = await db();
    let user = await loadUser(sql, { id: Number(t.u) });
    if (!user || !user.active || passwordStamp(user.password_hash) !== t.pw) return bad(START_AGAIN, 400, { restart: true });

    const policy = await getSecurity(sql);
    const done = Array.isArray(t.done) ? [...t.done] : [];
    const step = pendingSteps(user, policy, { starting: !!t.st, done })[0];
    let recoveryCodes = null;
    let usedRecovery = false;

    if (step === "code" || step === "setup") {
      if (await codeThrottled(sql, user.id)) {
        return bad("Too many wrong codes. Wait 15 minutes, then sign in again.", 429, { restart: true });
      }
    }

    if (step === "code") {
      const how = await checkSecondFactor(sql, user, { code: b.code, recovery: b.recovery });
      if (how === "reused") {
        return bad("That code was just used. Wait for the next one in your app; they change every 30 seconds.", 400, { reused: true });
      }
      if (!how) {
        await recordAttempt(sql, { userId: user.id, email: user.email, ok: false, reason: "wrong code", ip, ua });
        return bad(b.recovery
          ? "That recovery code isn't right, or it has been used already."
          : "That code didn't match. Use the newest code in your authenticator app.");
      }
      usedRecovery = how === "recovery";
      if (usedRecovery) {
        await logActivity(sql, user, "updated", "user", user.id, "signed in with a recovery code");
      }
    } else if (step === "setup") {
      const secret = pendingSecret(t);
      if (!secret) return bad(START_AGAIN, 400, { restart: true });
      const at = verifyTotp(secret, b.code);
      if (at == null) {
        await recordAttempt(sql, { userId: user.id, email: user.email, ok: false, reason: "wrong code", ip, ua });
        return bad("That code didn't match. Check the app shows this studio's account and type the newest code.");
      }
      recoveryCodes = await enableTwoStep(sql, user.id, secret, at);
      await logActivity(sql, user, "updated", "user", user.id, "turned on two-step sign-in");
    } else if (step === "password") {
      const next = String(b.password || "");
      const has2fa = !!user.totp_enabled_at || done.includes("setup");
      const business = await getBusiness(sql);
      const problem = await checkNewPassword(next, { has2fa, email: user.email, name: user.name, studio: business.name });
      if (problem) return bad(problem);
      if (await verifyPassword(next, user.password_hash)) return bad("Pick a password that's different from the one you signed in with.");
      const hash = await hashPassword(next);
      await sql`UPDATE users SET password_hash = ${hash}, must_change_password = false, password_changed_at = now() WHERE id = ${user.id}`;
      await logActivity(sql, user, "updated", "user", user.id, "chose a new password while signing in");
    } else if (step) {
      return bad(START_AGAIN, 400, { restart: true });
    }

    if (step) done.push(step);
    user = await loadUser(sql, { id: user.id });
    const next = await nextStepResponse(user, policy, { ...t, done, st: step === "password" ? 0 : t.st });
    if (next) return NextResponse.json({ ...next, ...(recoveryCodes ? { recoveryCodes } : {}) });

    const session = await finishSignIn(sql, user, { remember: !!t.r, ip, ua, reason: usedRecovery ? "recovery code" : "" });
    const res = NextResponse.json({ ok: true, ...(recoveryCodes ? { recoveryCodes } : {}) });
    res.cookies.set(SESSION_COOKIE, session.value, session.options);
    return res;
  } catch (err) {
    console.error("login step error", err);
    return bad("Sign-in isn't working right now. Try again in a minute.", 500);
  }
}
